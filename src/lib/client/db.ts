import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { BookMeta } from "zreader";

/** A book as stored locally: zreader's BookMeta plus where it came from. */
export interface StoredBook extends BookMeta {
  createdAt: string;
  fileName: string;
  fileSize: number;
  pageCount: number;
  /** "outline" = split from the PDF's table of contents; "single" = whole PDF as one chapter. */
  strategy: "outline" | "single";
}

export interface StoredChapter {
  /** `${bookId}/${chapterId}` */
  key: string;
  bookId: string;
  chapterId: string;
  html: string;
  contentHash: string;
}

interface ReaderDB extends DBSchema {
  books: { key: string; value: StoredBook; indexes: { createdAt: string } };
  chapters: { key: string; value: StoredChapter; indexes: { bookId: string } };
  /** The original PDF bytes, so a book can be re-parsed or downloaded later. */
  files: { key: string; value: Blob };
  /** zreader's own key/value records: highlights, notes, bookmarks, progress, pads, settings. */
  kv: { key: string; value: string };
}

let dbPromise: Promise<IDBPDatabase<ReaderDB>> | null = null;

export function db() {
  dbPromise ??= openDB<ReaderDB>("pdf-reader", 1, {
    upgrade(d) {
      d.createObjectStore("books", { keyPath: "id" }).createIndex("createdAt", "createdAt");
      d.createObjectStore("chapters", { keyPath: "key" }).createIndex("bookId", "bookId");
      d.createObjectStore("files");
      d.createObjectStore("kv");
    },
  });
  return dbPromise;
}

export async function listBooks(): Promise<StoredBook[]> {
  const all = await (await db()).getAllFromIndex("books", "createdAt");
  return all.reverse();
}

export async function getChapter(bookId: string, chapterId: string) {
  return (await db()).get("chapters", `${bookId}/${chapterId}`);
}

export async function saveBook(book: StoredBook, chapters: Omit<StoredChapter, "key" | "bookId">[], file: Blob) {
  const tx = (await db()).transaction(["books", "chapters", "files"], "readwrite");
  await Promise.all([
    tx.objectStore("books").put(book),
    tx.objectStore("files").put(file, book.id),
    ...chapters.map((c) =>
      tx.objectStore("chapters").put({ ...c, bookId: book.id, key: `${book.id}/${c.chapterId}` }),
    ),
    tx.done,
  ]);
}

export async function getFile(bookId: string) {
  return (await db()).get("files", bookId);
}

/** Every zreader key that belongs to a book (see zreader's store key layout). */
export function isBookKey(key: string, bookId: string) {
  return (
    key.includes(`:book:${bookId}:`) || // highlights / bookmarks / progress
    key.endsWith(`:pad:book:${bookId}`) || // book scratchpad
    key.includes(`:pad:chapter:${bookId}:`) // chapter scratchpads
  );
}

export async function deleteBook(bookId: string) {
  const d = await db();
  const tx = d.transaction(["books", "chapters", "files", "kv"], "readwrite");
  const chapterKeys = await tx.objectStore("chapters").index("bookId").getAllKeys(bookId);
  const kvKeys = (await tx.objectStore("kv").getAllKeys()).filter((k) => isBookKey(k, bookId));
  await Promise.all([
    tx.objectStore("books").delete(bookId),
    tx.objectStore("files").delete(bookId),
    ...chapterKeys.map((k) => tx.objectStore("chapters").delete(k)),
    ...kvKeys.map((k) => tx.objectStore("kv").delete(k)),
    tx.done,
  ]);
  return kvKeys;
}

export async function storageEstimate() {
  if (!navigator.storage?.estimate) return null;
  const { usage = 0, quota = 0 } = await navigator.storage.estimate();
  return { usage, quota };
}

/** Small app preferences (e.g. the publish key), kept beside zreader's records. */
export async function getPref(name: string) {
  return (await db()).get("kv", `app:${name}`);
}
export async function setPref(name: string, value: string | null) {
  const d = await db();
  if (value === null) await d.delete("kv", `app:${name}`);
  else await d.put("kv", value, `app:${name}`);
}

export async function getChapters(bookId: string) {
  return (await db()).getAllFromIndex("chapters", "bookId", bookId);
}
