import { sanitizeHtml } from "zreader/content";
import { BOOK_ID, CHAPTER_ID, chapterHtml, getPublished, saveChapter } from "@/server/published";
import { checkPublishAuth } from "@/server/auth";

type Ctx = { params: Promise<{ id: string; chapter: string }> };
const MAX = 4 * 1024 * 1024; // stays under Vercel's 4.5 MB request body limit

/** A published chapter's HTML, for readers who don't have the book in their own browser. */
export async function GET(_request: Request, { params }: Ctx) {
  const { id, chapter } = await params;
  const book = await getPublished(id);
  if (!book || !book.chapters.some((c) => c.id === chapter)) return new Response("Not found", { status: 404 });
  return new Response(await chapterHtml(book, chapter), {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=0, s-maxage=60" },
  });
}

/** Upload one chapter (before committing the book). Server-side sanitized. */
export async function PUT(request: Request, { params }: Ctx) {
  const denied = checkPublishAuth(request);
  if (denied) return denied;
  const { id, chapter } = await params;
  if (!BOOK_ID.test(id) || !CHAPTER_ID.test(chapter)) return Response.json({ error: "bad id" }, { status: 400 });
  const html = await request.text();
  if (!html || html.length > MAX) return Response.json({ error: "chapter must be 1 byte to 4 MB" }, { status: 413 });
  // DOMPurify drops data-* attributes here; zreader re-derives the same block ids
  // in the browser (ensureBlockIds), so highlights still anchor identically.
  await saveChapter(id, chapter, sanitizeHtml(html));
  return new Response(null, { status: 204 });
}
