import "server-only";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Where published books live. Vercel Blob when BLOB_READ_WRITE_TOKEN is set
 * (Vercel adds it when you connect a Blob store), otherwise files under
 * `.data/` for local development and self-hosting.
 */
export interface Store {
  kind: "vercel-blob" | "filesystem";
  getText(key: string): Promise<string | null>;
  putText(key: string, text: string, contentType: string): Promise<void>;
  list(prefix: string): Promise<string[]>;
  deletePrefix(prefix: string): Promise<void>;
}

function filesystemStore(root: string): Store {
  const abs = (key: string) => {
    const p = path.resolve(root, key);
    if (!p.startsWith(path.resolve(root) + path.sep)) throw new Error("bad key");
    return p;
  };
  return {
    kind: "filesystem",
    async getText(key) {
      try {
        return await readFile(abs(key), "utf8");
      } catch {
        return null;
      }
    },
    async putText(key, text) {
      const p = abs(key);
      await mkdir(path.dirname(p), { recursive: true });
      const tmp = `${p}.${process.pid}.tmp`;
      await writeFile(tmp, text, "utf8");
      await rename(tmp, p);
    },
    async list(prefix) {
      const dir = abs(prefix.replace(/\/+$/, "") || ".");
      const out: string[] = [];
      const walk = async (d: string) => {
        let entries;
        try {
          entries = await readdir(d, { withFileTypes: true });
        } catch {
          return;
        }
        for (const e of entries) {
          const full = path.join(d, e.name);
          if (e.isDirectory()) await walk(full);
          else if (!e.name.endsWith(".tmp")) out.push(path.relative(root, full).split(path.sep).join("/"));
        }
      };
      await walk(dir);
      return out;
    },
    async deletePrefix(prefix) {
      await rm(abs(prefix.replace(/\/+$/, "")), { recursive: true, force: true });
    },
  };
}

function blobStore(): Store {
  const access = (process.env.BLOB_ACCESS === "public" ? "public" : "private") as "public" | "private";
  const blob = () => import("@vercel/blob");
  return {
    kind: "vercel-blob",
    async getText(key) {
      const { get } = await blob();
      const res = await get(key, { access, useCache: false }).catch(() => null);
      if (!res || res.statusCode !== 200) return null;
      return new Response(res.stream).text();
    },
    async putText(key, text, contentType) {
      const { put } = await blob();
      await put(key, text, { access, contentType, addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 60 });
    },
    async list(prefix) {
      const { list } = await blob();
      const out: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await list({ prefix, cursor, limit: 1000 });
        out.push(...page.blobs.map((b) => b.pathname));
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      return out;
    },
    async deletePrefix(prefix) {
      const { del } = await blob();
      const keys = await this.list(prefix);
      for (let i = 0; i < keys.length; i += 500) await del(keys.slice(i, i + 500));
    },
  };
}

let store: Store | null = null;
export function getStore(): Store {
  store ??= process.env.BLOB_READ_WRITE_TOKEN
    ? blobStore()
    : filesystemStore(path.resolve(/*turbopackIgnore: true*/ process.env.DATA_DIR ?? path.join(/*turbopackIgnore: true*/ process.cwd(), ".data")));
  return store;
}
