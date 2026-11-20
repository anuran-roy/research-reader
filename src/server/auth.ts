import "server-only";
import { timingSafeEqual } from "node:crypto";

/**
 * Publishing writes to a public site, so it needs PUBLISH_KEY.
 * - PUBLISH_KEY set: requests must send `Authorization: Bearer <key>`.
 * - Unset in development: open, so `npm run dev` just works.
 * - Unset in production: publishing is off.
 */
export function publishMode(): "key" | "open" | "disabled" {
  // Vercel's filesystem is read-only: without a Blob store there is nowhere to write
  if (process.env.VERCEL && !process.env.BLOB_READ_WRITE_TOKEN) return "disabled";
  if (process.env.PUBLISH_KEY) return "key";
  return process.env.NODE_ENV === "production" ? "disabled" : "open";
}

export function checkPublishAuth(request: Request): Response | null {
  const mode = publishMode();
  if (mode === "open") return null;
  if (mode === "disabled") {
    return Response.json(
      { error: "Publishing is turned off on this server. Set PUBLISH_KEY (and, on Vercel, connect a Blob store)." },
      { status: 403 },
    );
  }
  const sent = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const want = process.env.PUBLISH_KEY!;
  const ok = sent.length === want.length && timingSafeEqual(Buffer.from(sent), Buffer.from(want));
  return ok ? null : Response.json({ error: "Wrong or missing publish key." }, { status: 401 });
}
