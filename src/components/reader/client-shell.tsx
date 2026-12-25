"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import NextLink from "next/link";
import { Loader2Icon } from "lucide-react";
import { HIGHLIGHT_COLORS } from "zreader";
import { ScratchpadMath } from "zreader/math/katex";
import { ReaderProvider, type LinkComponent } from "zreader/react";
import { ScratchpadSandbox } from "zreader/sandbox/browser";
import { createIndexedDBAdapter } from "@/lib/client/idb-adapter";
import { listBooks, type StoredBook } from "@/lib/client/db";
import { LibraryProvider, useBookLibrary } from "@/lib/client/library";

type Adapter = Awaited<ReturnType<typeof createIndexedDBAdapter>>;
type Boot = { status: "loading" } | { status: "ready"; adapter: Adapter; books: StoredBook[] } | { status: "error" };

const Link: LinkComponent = ({ href, ...rest }) => <NextLink href={href} {...rest} />;

/** Loads zreader's records and the local catalogue from IndexedDB, then mounts the reader. */
export function ClientShell({ children }: { children: ReactNode }) {
  const [boot, setBoot] = useState<Boot>({ status: "loading" });
  useEffect(() => {
    Promise.all([createIndexedDBAdapter(), listBooks()])
      .then(([adapter, books]) => setBoot({ status: "ready", adapter, books }))
      .catch((e) => {
        console.error(e);
        setBoot({ status: "error" });
      });
  }, []);

  if (boot.status === "loading") {
    return (
      <div className="flex min-h-svh items-center justify-center">
        <Loader2Icon className="text-muted-foreground size-5 animate-spin" />
      </div>
    );
  }
  if (boot.status === "error") {
    return (
      <div className="flex min-h-svh items-center justify-center p-6">
        <div className="max-w-md space-y-2 text-center">
          <p className="font-semibold">This browser isn&apos;t letting the page use IndexedDB.</p>
          <p className="text-muted-foreground text-sm">
            Your library, highlights and notes are stored in IndexedDB. Private browsing or blocked site data usually causes this.
          </p>
        </div>
      </div>
    );
  }
  return (
    <LibraryProvider adapter={boot.adapter} initialBooks={boot.books}>
      <Reader adapter={boot.adapter}>{children}</Reader>
    </LibraryProvider>
  );
}

function Reader({ adapter, children }: { adapter: Adapter; children: ReactNode }) {
  const { books } = useBookLibrary();
  // Reader options, with every highlight colour, pad scope and theme switched on.
  const overrides = useMemo(
    () => ({
      basePath: "/books",
      highlightColors: [...HIGHLIGHT_COLORS],
      defaultHighlightColor: "yellow" as const,
      scratchpad: { enabled: true, scopes: ["chapter" as const, "book" as const, "global" as const] },
      themes: ["system" as const, "light" as const, "sepia" as const, "dark" as const],
      backupReminder: true,
    }),
    [],
  );
  return (
    <ReaderProvider books={books} adapter={adapter} overrides={overrides} Link={Link} onStorageError={(e) => console.error(e)}>
      {/* Turns on runnable Python and JavaScript in scratchpads. */}
      <ScratchpadSandbox />
      {/* Renders $…$ and $$…$$ in scratchpads with KaTeX, loaded on the first formula. */}
      <ScratchpadMath />
      {children}
    </ReaderProvider>
  );
}
