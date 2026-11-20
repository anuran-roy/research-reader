"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { BookMeta } from "zreader";
import { deleteBook as dbDelete, listBooks, type StoredBook } from "./db";
import type { createIndexedDBAdapter } from "./idb-adapter";
import { fetchCatalogue, publishBook, unpublishBook, type Catalogue, type PublishedBook } from "./publish";

type Adapter = Awaited<ReturnType<typeof createIndexedDBAdapter>>;

/** A book known to this browser, the server, or both. */
export interface LibraryEntry {
  id: string;
  meta: BookMeta;
  /** Parsed in this browser and stored in IndexedDB. */
  local?: StoredBook;
  /** Published on the server: readable by agents and by anyone with the link. */
  published?: PublishedBook;
}

interface LibraryValue {
  entries: LibraryEntry[];
  books: BookMeta[];
  catalogue: Omit<Catalogue, "books"> | null;
  catalogueError: string | null;
  get(id: string): LibraryEntry | undefined;
  refresh(): Promise<void>;
  removeLocal(bookId: string): Promise<void>;
  publish(bookId: string, onProgress?: (done: number, total: number) => void): Promise<void>;
  unpublish(bookId: string): Promise<void>;
}

const Ctx = createContext<LibraryValue | null>(null);

export function LibraryProvider({
  adapter,
  initialBooks,
  children,
}: {
  adapter: Adapter;
  initialBooks: StoredBook[];
  children: ReactNode;
}) {
  const [local, setLocal] = useState(initialBooks);
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);
  const [catalogueError, setCatalogueError] = useState<string | null>(null);

  const loadCatalogue = useCallback(async () => {
    try {
      setCatalogue(await fetchCatalogue());
      setCatalogueError(null);
    } catch (e) {
      setCatalogueError((e as Error).message);
    }
  }, []);
  const refresh = useCallback(async () => {
    const [books] = await Promise.all([listBooks(), loadCatalogue()]);
    setLocal(books);
  }, [loadCatalogue]);

  useEffect(() => {
    void loadCatalogue();
  }, [loadCatalogue]);

  const entries = useMemo(() => {
    const byId = new Map<string, LibraryEntry>();
    for (const b of local) byId.set(b.id, { id: b.id, meta: b, local: b });
    for (const p of catalogue?.books ?? []) {
      const e = byId.get(p.id);
      if (e) e.published = p;
      else byId.set(p.id, { id: p.id, meta: p, published: p });
    }
    return [...byId.values()];
  }, [local, catalogue]);

  const removeLocal = useCallback(
    async (bookId: string) => {
      adapter.removeMany(await dbDelete(bookId));
      await refresh();
    },
    [adapter, refresh],
  );
  const publish = useCallback(
    async (bookId: string, onProgress?: (done: number, total: number) => void) => {
      const book = local.find((b) => b.id === bookId);
      if (!book) throw new Error("Only books parsed in this browser can be published.");
      await publishBook(book, onProgress);
      await loadCatalogue();
    },
    [local, loadCatalogue],
  );
  const unpublish = useCallback(
    async (bookId: string) => {
      await unpublishBook(bookId);
      await loadCatalogue();
    },
    [loadCatalogue],
  );

  const value = useMemo<LibraryValue>(
    () => ({
      entries,
      books: entries.map((e) => e.meta),
      catalogue: catalogue ? { publish: catalogue.publish, storage: catalogue.storage } : null,
      catalogueError,
      get: (id) => entries.find((e) => e.id === id),
      refresh,
      removeLocal,
      publish,
      unpublish,
    }),
    [entries, catalogue, catalogueError, refresh, removeLocal, publish, unpublish],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useBookLibrary() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useBookLibrary outside LibraryProvider");
  return v;
}
