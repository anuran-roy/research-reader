import "server-only";
import type { BookMeta, ChapterMeta } from "zreader";
import type { AgentContentSource } from "zreader/agent";
import type { BookEntry, ChapterEntry, ChapterLookup } from "zreader/content";
import { getStore } from "./store";

/** What the server keeps per published book (chapters are separate HTML files). */
export interface PublishedBook extends BookMeta {
  publishedAt: string;
  updatedAt: string;
  pageCount?: number;
  fileName?: string;
}

export const BOOK_ID = /^pdf-[a-f0-9]{16}$/;
export const CHAPTER_ID = /^[a-z0-9][a-z0-9-]{0,80}$/;
const bookKey = (id: string) => `books/${id}/book.json`;
export const chapterKey = (id: string, chapterId: string) => `books/${id}/chapters/${chapterId}.html`;

// ---------------------------------------------------------------- catalogue

const TTL = 30_000; // published content is cached per server instance for 30s
let catalogue: { at: number; books: Promise<PublishedBook[]> } | null = null;
const bodies = new Map<string, { updatedAt: string; html: Promise<string> }>();

export function invalidate() {
  catalogue = null;
}

export async function listPublished(): Promise<PublishedBook[]> {
  if (!catalogue || Date.now() - catalogue.at > TTL) {
    const books = (async () => {
      const store = getStore();
      const keys = (await store.list("books/")).filter((k) => k.endsWith("/book.json"));
      const all = await Promise.all(keys.map(async (k) => JSON.parse((await store.getText(k)) ?? "null") as PublishedBook | null));
      return all.filter((b): b is PublishedBook => !!b).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
    })();
    catalogue = { at: Date.now(), books };
    books.catch(() => (catalogue = null));
  }
  return catalogue.books;
}

export async function getPublished(id: string) {
  return (await listPublished()).find((b) => b.id === id) ?? null;
}

export async function chapterHtml(book: PublishedBook, chapterId: string): Promise<string> {
  const k = `${book.id}/${chapterId}`;
  const hit = bodies.get(k);
  if (hit && hit.updatedAt === book.updatedAt) return hit.html;
  const html = getStore()
    .getText(chapterKey(book.id, chapterId))
    .then((t) => t ?? "");
  bodies.set(k, { updatedAt: book.updatedAt, html });
  return html;
}

export async function saveChapter(id: string, chapterId: string, html: string) {
  await getStore().putText(chapterKey(id, chapterId), html, "text/html; charset=utf-8");
}

/** Commit a book: written last, so a book is only listed once all its chapters are stored. */
export async function commitBook(book: PublishedBook) {
  const store = getStore();
  const wanted = new Set(book.chapters.map((c) => chapterKey(book.id, c.id)));
  const missing = [];
  for (const k of wanted) if ((await store.getText(k)) === null) missing.push(k);
  if (missing.length) throw new Error(`missing chapters: ${missing.join(", ")}`);
  // drop chapters from an earlier publish that this one no longer has
  for (const k of await store.list(`books/${book.id}/chapters/`)) if (!wanted.has(k)) await store.deletePrefix(k);
  await store.putText(bookKey(book.id), JSON.stringify(book), "application/json");
  invalidate();
}

export async function unpublish(id: string) {
  await getStore().deletePrefix(`books/${id}/`);
  for (const k of bodies.keys()) if (k.startsWith(`${id}/`)) bodies.delete(k);
  invalidate();
}

// ---------------------------------------------------------------- zreader agent source

async function toEntry(book: PublishedBook): Promise<BookEntry> {
  const mtimeMs = Date.parse(book.updatedAt);
  const chapterEntries: ChapterEntry[] = await Promise.all(
    book.chapters.map(async (c: ChapterMeta) => ({
      ...c,
      bookId: book.id,
      file: `published/${book.id}/${c.id}.html`,
      format: "html" as const,
      data: { updated: book.updatedAt.slice(0, 10) },
      body: await chapterHtml(book, c.id),
      draft: false,
      mtimeMs,
    })),
  );
  const { publishedAt, updatedAt, pageCount, fileName, ...meta } = book;
  return {
    ...meta,
    data: { publishedAt, updatedAt, pageCount, fileName },
    dir: `published/${book.id}`,
    chapterEntries,
  };
}

/** The published books, in the shape zreader's agent handler reads. */
export const publishedSource: AgentContentSource = {
  async getBooks() {
    return Promise.all((await listPublished()).map(toEntry));
  },
  async getBook(bookId) {
    const book = await getPublished(bookId);
    return book ? toEntry(book) : null;
  },
  async getChapter(bookId, chapterId): Promise<ChapterLookup | null> {
    const raw = await getPublished(bookId);
    if (!raw) return null;
    const book = await toEntry(raw);
    const index = book.chapterEntries.findIndex((c) => c.id === chapterId);
    if (index < 0) return null;
    return {
      book,
      chapter: book.chapterEntries[index],
      index,
      prev: book.chapters[index - 1] ?? null,
      next: book.chapters[index + 1] ?? null,
    };
  },
};
