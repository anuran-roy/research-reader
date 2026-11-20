import { BOOK_ID, CHAPTER_ID, commitBook, getPublished, invalidate, unpublish, type PublishedBook } from "@/server/published";
import { checkPublishAuth } from "@/server/auth";

type Ctx = { params: Promise<{ id: string }> };
const str = (v: unknown, max = 500) => (typeof v === "string" && v.length <= max ? v : undefined);

/** Commit a publish: chapters must already be uploaded. Body: the book's metadata. */
export async function PUT(request: Request, { params }: Ctx) {
  const denied = checkPublishAuth(request);
  if (denied) return denied;
  const { id } = await params;
  if (!BOOK_ID.test(id)) return Response.json({ error: "bad book id" }, { status: 400 });

  const input = (await request.json().catch(() => null)) as Partial<PublishedBook> | null;
  const chapters = Array.isArray(input?.chapters) ? input.chapters : [];
  if (!input || !str(input.title) || chapters.length === 0 || chapters.length > 2000) {
    return Response.json({ error: "title and 1 to 2000 chapters are required" }, { status: 400 });
  }
  let clean;
  try {
    clean = chapters.map((c, order) => {
    if (!c || !CHAPTER_ID.test(String(c.id)) || !str(c.title)) throw new Error("bad chapter");
    return {
      id: String(c.id),
      title: str(c.title)!,
      order,
      ...(str(c.label, 60) && { label: str(c.label, 60) }),
      ...(str(c.number, 12) && { number: str(c.number, 12) }),
      ...(str(c.part, 200) && { part: str(c.part, 200) }),
    };
    });
  } catch {
    return Response.json({ error: "every chapter needs a valid id and title" }, { status: 400 });
  }

  const existing = await getPublished(id);
  const now = new Date().toISOString();
  const book: PublishedBook = {
    id,
    title: str(input.title)!,
    subtitle: str(input.subtitle),
    authors: (Array.isArray(input.authors) ? input.authors : []).map((a) => str(a, 200)).filter((a): a is string => !!a).slice(0, 20),
    description: str(input.description, 1000),
    chapters: clean,
    pageCount: typeof input.pageCount === "number" ? input.pageCount : undefined,
    fileName: str(input.fileName, 300),
    publishedAt: existing?.publishedAt ?? now,
    updatedAt: now,
  };
  try {
    await commitBook(book);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 409 });
  }
  return Response.json({ book });
}

export async function DELETE(request: Request, { params }: Ctx) {
  const denied = checkPublishAuth(request);
  if (denied) return denied;
  const { id } = await params;
  if (!BOOK_ID.test(id)) return Response.json({ error: "bad book id" }, { status: 400 });
  await unpublish(id);
  invalidate();
  return new Response(null, { status: 204 });
}
