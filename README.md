# PDF Reader: zreader + Next.js + shadcn/ui

Upload a PDF, read it as chapters, and publish it so AI agents can read it too.

- **Parsing is local.** pdf.js runs in the browser. Chapters come from the PDF's outline (its table of contents), cut where each chapter actually starts, with sections as headings. No usable outline means the whole PDF is one chapter. No LLM calls anywhere.
- **Your data is local.** Books, chapters, the original PDF, highlights, notes, bookmarks, scratchpads (and images pasted into them) and progress live in IndexedDB.
- **Publishing is opt-in, per book.** "Publish for agents" uploads only the parsed chapter HTML and the book's metadata. The PDF and your annotations never leave the browser. The server sanitizes everything it stores.

## zreader features

| Reader (`zreader/react`) | Agent layer (`zreader/agent`, `zreader/plugins/agent`, `zreader/agent/react`) |
| --- | --- |
| Highlights in all 6 colours, notes | `.md` twins: `/books.md`, `/books/<book>.md`, `/books/<book>/<chapter>.md` |
| Sentence-tap highlight mode | `frontmatter()`: YAML title, canonical, last_updated, book, label |
| Bookmarks, reading progress, resume | `llmsTxt({ full, root })`: `/llms.txt`, `/llms-full.txt`, `/books/llms.txt`, `/books/llms-full.txt` |
| Scratchpad: chapter, book and global | `notFound()`: 404s that list valid book and chapter ids |
| Themes (light, sepia, dark), type settings | `cors()`: `Access-Control-Allow-Origin: *` and preflights |
| Scratchpad math: `$…$` and `$$…$$` with KaTeX | |
| Runnable Python and JavaScript in scratchpads | |
| Images pasted into notes and scratchpads | |
| JSON backup and restore, images included | `mcp()`: MCP server at `POST /books/mcp` (list_books, get_book, get_chapter, search) |
| Contents / highlights / bookmarks sheet | `<CopyReference markdown />`: Copy reference, Open in ChatGPT / Claude / Grok |
| | `<MarkdownAlternate />`: `<link rel="alternate" type="text/markdown">` per chapter |

Scratchpad code runs in a sandboxed iframe with no access to your notes or the internet. The first Python run downloads Pyodide (about 10 MB) from cdn.jsdelivr.net.

The shelf and its plugins are declared in `src/reader.config.ts`.

## Run locally

    npm install          # also packs pdf.js CMaps/fonts into public/pdfjs
    npm run dev          # publishing is open in dev, stored under .data/

Production locally:

    npm run build
    PUBLISH_KEY=some-secret npm start

## Deploy to Vercel

1. Push this folder to a Git repo and import it in Vercel, or run `vercel`.
2. In the project, open Storage and connect a **Blob** store. Vercel adds `BLOB_READ_WRITE_TOKEN`. If the store is public, also set `BLOB_ACCESS=public`.
3. Add `PUBLISH_KEY` (any long random string). The site asks for it the first time you publish and remembers it in that browser.
4. Optional: set `PUBLIC_ORIGIN=https://your-domain` so every agent link uses your domain.
5. Deploy. Your MCP endpoint is `https://your-domain/books/mcp`.

Without a Blob store on Vercel, publishing is switched off (Vercel's filesystem is read-only). Reading and local parsing still work. See `.env.example` for all settings.

## How it fits together

    src/reader.config.ts                   the /books shelf and every agent plugin
    next.config.ts                         rewrites agent URLs (beforeFiles) to /api/agent
    src/app/api/agent/route.ts             zreader's createAgentHandler (twins, llms.txt, MCP…)
    src/server/published.ts                published books as a zreader AgentContentSource
    src/server/store.ts                    Vercel Blob, or .data/ on disk
    src/server/auth.ts                     PUBLISH_KEY check
    src/app/api/published/...              catalogue, publish/unpublish, chapter HTML
    src/app/books/...                      reader pages (client components)
    src/components/reader/                 library, contents and chapter screens
    src/lib/client/pdf-to-book.ts          PDF -> chapters
    src/lib/client/idb-adapter.ts          zreader storage on IndexedDB (+ cross-tab sync)
    src/lib/client/publish.ts              browser side of publishing

Anyone with the link can open a published book. Their browser reads the published copy and keeps their own highlights and notes in their own IndexedDB.

## Checking the parser

    npm run test:parse -- path/to/file.pdf
