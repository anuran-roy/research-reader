import "server-only";
import { createAgentHandler } from "zreader/agent";
import { resolveConfig } from "zreader/config";
import readerConfig from "@/reader.config";
import { publishedSource } from "./published";

/** zreader's resolved config (validated), from src/reader.config.ts. */
export const resolved = resolveConfig(readerConfig, null, { root: process.cwd(), source: "src/reader.config.ts" });
export const shelf = resolved.shelves[0];

/**
 * zreader's agent layer over the published books: .md twins of the shelf,
 * every book and every chapter, plus the frontmatter, llms.txt, notFound,
 * cors and mcp plugins declared in reader.config.ts.
 */
export const agentHandler = createAgentHandler({
  sources: [{ shelf, api: publishedSource }],
  origin: process.env.PUBLIC_ORIGIN || undefined,
  cacheControl: "public, max-age=0, s-maxage=60, stale-while-revalidate=600",
});
