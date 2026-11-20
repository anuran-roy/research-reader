import type { BookMeta } from "zreader";
import { getChapters, getPref, setPref, type StoredBook } from "./db";

export interface PublishedBook extends BookMeta {
  publishedAt: string;
  updatedAt: string;
  pageCount?: number;
  fileName?: string;
}
export interface Catalogue {
  books: PublishedBook[];
  publish: "key" | "open" | "disabled";
  storage: "vercel-blob" | "filesystem";
}

export class NeedsKeyError extends Error {}

export async function fetchCatalogue(): Promise<Catalogue> {
  const res = await fetch("/api/published", { cache: "no-store" });
  if (!res.ok) throw new Error(`catalogue: HTTP ${res.status}`);
  return res.json();
}

async function authHeaders(): Promise<Record<string, string>> {
  const key = await getPref("publishKey");
  return key ? { Authorization: `Bearer ${key}` } : {};
}
export const savePublishKey = (key: string | null) => setPref("publishKey", key);

async function check(res: Response) {
  if (res.ok) return;
  const msg = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${res.status}`;
  if (res.status === 401) throw new NeedsKeyError(msg);
  throw new Error(msg);
}

/**
 * Send a locally parsed book to the server so agents can read it. Only the
 * chapter HTML and book metadata leave the browser: never the PDF, and never
 * highlights, notes, bookmarks or progress.
 */
export async function publishBook(book: StoredBook, onProgress?: (done: number, total: number) => void) {
  const headers = await authHeaders();
  const chapters = new Map((await getChapters(book.id)).map((c) => [c.chapterId, c.html]));
  let done = 0;
  for (const ch of book.chapters) {
    const html = chapters.get(ch.id);
    if (html == null) throw new Error(`chapter ${ch.id} is missing locally`);
    if (html.length > 4 * 1024 * 1024) throw new Error(`"${ch.title}" is over 4 MB, too large to publish`);
    await check(
      await fetch(`/api/published/${book.id}/chapters/${ch.id}`, {
        method: "PUT",
        headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
        body: html,
      }),
    );
    onProgress?.(++done, book.chapters.length);
  }
  const { title, subtitle, authors, description, chapters: metas, pageCount, fileName } = book;
  await check(
    await fetch(`/api/published/${book.id}`, {
      method: "PUT",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ title, subtitle, authors, description, chapters: metas, pageCount, fileName }),
    }),
  );
}

export async function unpublishBook(bookId: string) {
  await check(await fetch(`/api/published/${bookId}`, { method: "DELETE", headers: await authHeaders() }));
}

export async function fetchPublishedChapter(bookId: string, chapterId: string) {
  const res = await fetch(`/api/published/${bookId}/chapters/${chapterId}`);
  return res.ok ? res.text() : null;
}
