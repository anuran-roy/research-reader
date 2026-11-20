import { listPublished } from "@/server/published";
import { publishMode } from "@/server/auth";
import { getStore } from "@/server/store";

/** Public catalogue of published books, plus how publishing is configured. */
export async function GET() {
  const books = await listPublished();
  return Response.json(
    { books, publish: publishMode(), storage: getStore().kind },
    { headers: { "Cache-Control": "no-store" } },
  );
}
