import type { NextConfig } from "next";
import { SERVER_EXTERNALS } from "zreader/next";

// Agent URLs zreader serves. They are rewritten before the filesystem/pages
// so /books/<book>/<chapter>.md never hits the reader page route.
const agent = (source: string) => ({ source, destination: `/api/agent?path=${source}` });

const nextConfig: NextConfig = {
  // jsdom / DOMPurify and zreader's content tooling stay as runtime requires on the server
  serverExternalPackages: SERVER_EXTERNALS,
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/books.md", destination: "/api/agent?path=/books.md" },
        { source: "/books/:path(.+\\.md)", destination: "/api/agent?path=/books/:path" },
        agent("/books/llms.txt"),
        agent("/books/llms-full.txt"),
        agent("/books/mcp"),
        agent("/llms.txt"),
        agent("/llms-full.txt"),
      ],
    };
  },
};

export default nextConfig;
