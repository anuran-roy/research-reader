import { defineConfig } from "zreader/config";
import { cors, frontmatter, llmsTxt, mcp, notFound } from "zreader/plugins/agent";

/**
 * One bookshelf at /books. Its content is not a folder of files: it is the set
 * of books readers chose to publish (see src/server/published.ts). Every agent
 * plugin zreader ships is switched on.
 */
export default defineConfig({
  bookshelves: [
    {
      id: "library",
      basePath: "/books",
      title: "PDF Library",
      description: "Books converted from PDF in the reader's browser and published for AI agents.",
      agent: {
        plugins: [
          frontmatter(), // YAML frontmatter on every .md twin (title, canonical, last_updated…)
          llmsTxt({ full: true, root: true }), // /books/llms.txt, /books/llms-full.txt, /llms.txt, /llms-full.txt
          notFound(), // 404s that list the valid book and chapter ids
          cors(), // Access-Control-Allow-Origin: * + OPTIONS preflights
          mcp(), // stateless MCP server at POST /books/mcp
        ],
      },
    },
  ],
});
