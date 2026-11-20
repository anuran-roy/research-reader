import { agentHandler } from "@/server/agent";

/**
 * Every agent URL is rewritten here by next.config.ts (beforeFiles), with the
 * original path in `?path=`. We rebuild the original request so zreader sees
 * /books/<book>/<chapter>.md, /llms.txt, POST /books/mcp, etc.
 */
async function handle(request: Request) {
  const url = new URL(request.url);
  // Next keeps the visitor's URL on rewritten requests; `?path=` is the fallback
  const original = url.pathname.startsWith("/api/agent") ? url.searchParams.get("path") : url.pathname;
  if (!original?.startsWith("/")) return new Response("Not found", { status: 404 });
  const target = new URL(original, url.origin);
  const body = request.method === "POST" ? await request.arrayBuffer() : undefined;
  const res = await agentHandler(new Request(target, { method: request.method, headers: request.headers, body }));
  return res ?? new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

export const GET = handle;
export const HEAD = handle;
export const POST = handle;
export const OPTIONS = handle;
