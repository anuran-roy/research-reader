"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import DOMPurify from "dompurify";
import { Loader2Icon } from "lucide-react";
import { Reader } from "zreader/react";
import { CopyReference, MarkdownAlternate } from "zreader/agent/react";
import { getChapter } from "@/lib/client/db";
import { fetchPublishedChapter } from "@/lib/client/publish";
import { useBookLibrary } from "@/lib/client/library";
import { hashString } from "zreader";
import { NotFound } from "./not-found";

type State = { status: "loading" } | { status: "missing" } | { status: "ready"; key: string; html: string; hash: string };

export function ChapterPage() {
  const { book: bookId = "", chapter: chapterId = "" } = useParams<{ book: string; chapter: string }>();
  const { get } = useBookLibrary();
  const entry = get(bookId);
  const known = !!entry?.meta.chapters.some((c) => c.id === chapterId);
  const isLocal = !!entry?.local;
  const key = `${bookId}/${chapterId}`;
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    if (!known) return;
    let live = true;
    (async () => {
      // This browser's own parse first; otherwise the published copy from the server.
      const local = isLocal ? await getChapter(bookId, chapterId) : undefined;
      const html = local?.html ?? (await fetchPublishedChapter(bookId, chapterId));
      if (!live) return;
      if (html == null) return setState({ status: "missing" });
      setState({
        status: "ready",
        key,
        html: DOMPurify.sanitize(html, { ADD_ATTR: ["data-block-id"] }),
        hash: local?.contentHash ?? hashString(html),
      });
    })();
    return () => {
      live = false;
    };
  }, [bookId, chapterId, key, known, isLocal]);

  if (!entry) return <NotFound />;
  if (!known || state.status === "missing") return <NotFound what="chapter" />;
  if (state.status === "loading" || state.key !== key) {
    return (
      <div className="flex min-h-svh items-center justify-center">
        <Loader2Icon className="text-muted-foreground size-5 animate-spin" />
      </div>
    );
  }

  // Published books get zreader's agent actions: the Markdown twin in <head>,
  // and Copy reference / Open in ChatGPT, Claude or Grok pointing at that twin.
  const actions = entry.published ? (
    <>
      <MarkdownAlternate />
      <CopyReference markdown label="Copy reference" />
    </>
  ) : null;

  return <Reader key={key} book={bookId} chapter={chapterId} html={state.html} contentHash={state.hash} actions={actions} />;
}
