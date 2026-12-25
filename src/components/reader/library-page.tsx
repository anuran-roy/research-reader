"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { BookShelf, useBlobStore, useReaderStore } from "zreader/react";
import { collectGarbage, referencedBlobs, requestPersistentStorage } from "zreader";
import {
  BookOpenIcon,
  BotIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  FileUpIcon,
  GlobeIcon,
  GlobeLockIcon,
  HardDriveIcon,
  Loader2Icon,
  Trash2Icon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useBookLibrary, type LibraryEntry } from "@/lib/client/library";
import { getFile, storageEstimate, type StoredBook } from "@/lib/client/db";
import { importPdf } from "@/lib/client/import-pdf";
import { NeedsKeyError, savePublishKey } from "@/lib/client/publish";
import { downloadBlob } from "@/lib/client/download";

const PHASE_LABEL = { text: "Reading pages", outline: "Reading table of contents", build: "Building chapters" } as const;
const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`);

export function LibraryPage() {
  const { entries, refresh } = useBookLibrary();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [job, setJob] = useState<{ name: string; label: string; pct: number } | null>(null);

  const handleFiles = useCallback(
    async (files: FileList | File[]) => {
      const pdfs = [...files].filter((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name));
      if (!pdfs.length) return void toast.error("That isn't a PDF.");
      void requestPersistentStorage();
      let last: StoredBook | null = null;
      for (const file of pdfs) {
        setJob({ name: file.name, label: "Opening", pct: 0 });
        try {
          const { book, existed } = await importPdf(file, (phase, done, total) => {
            const span = phase === "text" ? [0, 85] : phase === "outline" ? [85, 90] : [90, 100];
            setJob({ name: file.name, label: PHASE_LABEL[phase], pct: span[0] + ((span[1] - span[0]) * done) / Math.max(total, 1) });
          });
          last = book;
          if (existed) toast.info(`"${book.title}" is already in your library.`);
          else
            toast.success(`Added "${book.title}"`, {
              description:
                book.strategy === "outline" ? `${book.chapters.length} chapters from its table of contents.` : "No usable table of contents, so it's one chapter.",
            });
        } catch (err) {
          console.error(err);
          toast.error(`Couldn't read ${file.name}`, { description: err instanceof Error ? err.message : String(err) });
        }
      }
      setJob(null);
      await refresh();
      if (pdfs.length === 1 && last) router.push(`/books/${last.id}`);
    },
    [router, refresh],
  );

  return (
    <div className="bg-background text-foreground min-h-svh">
      <header className="border-b">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-5 py-4">
          <BookOpenIcon className="size-5" />
          <span className="font-semibold">PDF Reader</span>
          <span className="text-muted-foreground hidden text-sm sm:inline">Parsed in your browser. Publish a book to make it readable by AI agents.</span>
          <div className="ml-auto">
            <StorageBadge dep={entries.length} />
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-6xl flex-col gap-10 px-5 py-8">
        <Card
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            if (!job) void handleFiles(e.dataTransfer.files);
          }}
          className={cn("border-dashed transition-colors", drag && "border-primary bg-accent")}
        >
          <CardHeader>
            <CardTitle>Add a PDF</CardTitle>
            <CardDescription>
              It&apos;s split into chapters using the PDF&apos;s table of contents, or kept as one chapter if it has none. Parsing runs on your
              device; nothing is uploaded unless you publish the book.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <input
              ref={input}
              type="file"
              accept="application/pdf,.pdf"
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files) void handleFiles(e.target.files);
                e.target.value = "";
              }}
            />
            {job ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2 text-sm">
                  <Loader2Icon className="size-4 animate-spin" />
                  <span className="truncate font-medium">{job.name}</span>
                  <span className="text-muted-foreground">· {job.label}</span>
                </div>
                <Progress value={job.pct} />
              </div>
            ) : (
              <Button onClick={() => input.current?.click()}>
                <FileUpIcon /> Choose PDF or drop it here
              </Button>
            )}
          </CardContent>
        </Card>

        {entries.length > 0 && (
          <>
            <section className="flex flex-col gap-4">
              <h2 className="text-lg font-semibold">Your shelf</h2>
              <BookShelf embedded />
            </section>
            <section className="flex flex-col gap-3">
              <h2 className="text-lg font-semibold">Books</h2>
              <div className="divide-y rounded-xl border">
                {entries.map((e) => (
                  <BookRow key={e.id} entry={e} />
                ))}
              </div>
            </section>
          </>
        )}

        <AgentEndpoints />
      </main>
    </div>
  );
}

function BookRow({ entry }: { entry: LibraryEntry }) {
  const { removeLocal, publish, unpublish, catalogue } = useBookLibrary();
  const store = useReaderStore();
  const blobs = useBlobStore();
  const [busy, setBusy] = useState<string | null>(null);
  const [askKey, setAskKey] = useState<null | (() => Promise<void>)>(null);
  const { local, published, meta } = entry;

  const withKey = async (action: () => Promise<void>) => {
    try {
      await action();
    } catch (e) {
      if (e instanceof NeedsKeyError) setAskKey(() => action);
      else toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const doPublish = () =>
    withKey(async () => {
      setBusy("Publishing");
      await publish(entry.id, (d, t) => setBusy(`Publishing ${d}/${t}`));
      toast.success(`"${meta.title}" is published`, { description: "Agents can now read it at its .md links, llms.txt and MCP." });
    });
  const doUnpublish = () =>
    withKey(async () => {
      setBusy("Unpublishing");
      await unpublish(entry.id);
      toast.success(`"${meta.title}" is no longer published`);
    });

  const publishDisabled = catalogue?.publish === "disabled";
  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">{meta.title}</div>
        <div className="text-muted-foreground truncate text-xs">
          {local ? `${local.fileName} · ${local.pageCount} pages · ${size(local.fileSize)}` : "Published copy · not stored in this browser"}
        </div>
      </div>
      {published ? (
        <Badge variant="secondary" className="gap-1">
          <GlobeIcon /> Published
        </Badge>
      ) : (
        <Badge variant="outline" className="gap-1">
          <GlobeLockIcon /> Private
        </Badge>
      )}
      <Badge variant="outline">{meta.chapters.length === 1 ? "1 chapter" : `${meta.chapters.length} chapters`}</Badge>

      {busy ? (
        <Button variant="outline" size="sm" disabled>
          <Loader2Icon className="animate-spin" /> {busy}
        </Button>
      ) : published ? (
        <>
          {local && (
            <Button variant="outline" size="sm" onClick={doPublish} disabled={publishDisabled} title="Upload the current local copy again">
              Update
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={doUnpublish} disabled={publishDisabled}>
            Unpublish
          </Button>
        </>
      ) : (
        <Button size="sm" onClick={doPublish} disabled={publishDisabled || !local} title={publishDisabled ? "Publishing is turned off on this server" : undefined}>
          <BotIcon /> Publish for agents
        </Button>
      )}

      {local && (
        <>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Download original PDF"
            onClick={async () => {
              const blob = await getFile(entry.id);
              if (blob) downloadBlob(local.fileName, blob);
              else toast.error("The original file isn't stored any more.");
            }}
          >
            <DownloadIcon />
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={`Delete ${meta.title}`}>
                <Trash2Icon />
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete &quot;{meta.title}&quot; from this browser?</AlertDialogTitle>
                <AlertDialogDescription>
                  This removes the PDF, its chapters, and every highlight, note, bookmark, scratchpad and reading position for it from this
                  browser.{published ? " The published copy stays online until you unpublish it." : ""}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  onClick={async () => {
                    await removeLocal(entry.id);
                    // images pasted into the deleted notes and pads live in zreader's own database
                    await collectGarbage(blobs, referencedBlobs(store), { graceMs: 0 });
                    toast.success(`Deleted "${meta.title}" from this browser`);
                  }}
                >
                  Delete
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
      <PublishKeyDialog
        open={!!askKey}
        onClose={() => setAskKey(null)}
        onSaved={() => {
          const retry = askKey;
          setAskKey(null);
          if (retry) void withKey(retry);
        }}
      />
    </div>
  );
}

function PublishKeyDialog({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const [key, setKey] = useState("");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            await savePublishKey(key.trim() || null);
            setKey("");
            onSaved();
          }}
        >
          <DialogHeader>
            <DialogTitle>Publish key</DialogTitle>
            <DialogDescription>
              This server only lets people with its publish key (the PUBLISH_KEY setting) publish books. It&apos;s saved in this browser&apos;s
              IndexedDB.
            </DialogDescription>
          </DialogHeader>
          <Input type="password" autoFocus value={key} onChange={(e) => setKey(e.target.value)} placeholder="Publish key" />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!key.trim()}>
              Save and retry
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AgentEndpoints() {
  const { catalogue, catalogueError, entries } = useBookLibrary();
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const published = entries.filter((e) => e.published).length;
  const rows = [
    { label: "Shelf (Markdown)", path: "/books.md" },
    { label: "llms.txt", path: "/llms.txt" },
    { label: "llms-full.txt (every chapter)", path: "/books/llms-full.txt" },
    { label: "MCP server (POST, streamable HTTP)", path: "/books/mcp" },
  ];
  const mcpConfig = JSON.stringify({ mcpServers: { "pdf-library": { type: "http", url: `${origin}/books/mcp` } } }, null, 2);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <BotIcon className="size-4" /> For AI agents
        </CardTitle>
        <CardDescription>
          {published
            ? `${published} published book${published === 1 ? "" : "s"}. Every page also has a Markdown twin: add .md to a book or chapter URL.`
            : "Nothing is published yet. Publish a book above and it appears at these addresses."}
          {catalogue && ` Publishing: ${catalogue.publish === "key" ? "needs the publish key" : catalogue.publish}. Storage: ${catalogue.storage}.`}
          {catalogueError && ` (Couldn't reach the server: ${catalogueError})`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {rows.map((r) => (
          <div key={r.path} className="flex items-center gap-3 text-sm">
            <span className="text-muted-foreground w-56 shrink-0">{r.label}</span>
            {r.path.endsWith("/mcp") ? (
              <code className="truncate">{origin + r.path}</code>
            ) : (
              <a className="truncate underline underline-offset-4" href={r.path} target="_blank" rel="noreferrer">
                <code>{origin + r.path}</code>
              </a>
            )}
            <CopyButton text={origin + r.path} />
          </div>
        ))}
        <div className="flex flex-col gap-2 pt-2">
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">MCP client config</span>
            <CopyButton text={mcpConfig} />
          </div>
          <pre className="bg-muted overflow-x-auto rounded-md p-3 text-xs">{mcpConfig}</pre>
        </div>
      </CardContent>
    </Card>
  );
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-7 shrink-0"
      aria-label="Copy"
      onClick={async () => {
        await navigator.clipboard.writeText(text).catch(() => {});
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
    >
      {done ? <CheckIcon /> : <CopyIcon />}
    </Button>
  );
}

function StorageBadge({ dep }: { dep: number }) {
  const [est, setEst] = useState<{ usage: number; quota: number } | null>(null);
  useEffect(() => {
    void storageEstimate().then(setEst);
  }, [dep]);
  if (!est) return null;
  return (
    <Badge variant="outline" className="gap-1.5 font-normal">
      <HardDriveIcon /> {size(est.usage)} in this browser
    </Badge>
  );
}
