import type { StorageAdapter } from "zreader";
import { db } from "./db";

type Msg = { key: string; value: string | null } | { key: null };

/**
 * zreader's StorageAdapter is synchronous, IndexedDB is not. So: load every
 * zreader record from IndexedDB into memory once, before the reader mounts,
 * serve reads from memory, and write through to IndexedDB in the background.
 * Other tabs are kept in sync over a BroadcastChannel.
 */
export async function createIndexedDBAdapter(): Promise<StorageAdapter & { removeMany(keys: string[]): void }> {
  const d = await db();
  const map = new Map<string, string>();
  const tx = d.transaction("kv");
  let cursor = await tx.store.openCursor();
  while (cursor) {
    map.set(cursor.key, cursor.value);
    cursor = await cursor.continue();
  }

  const listeners = new Set<(key: string | null) => void>();
  const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("pdf-reader:kv") : null;
  const notify = (key: string | null) => listeners.forEach((l) => l(key));

  channel?.addEventListener("message", (e: MessageEvent<Msg>) => {
    const m = e.data;
    if (m.key === null) {
      // bulk change elsewhere: reload everything from IndexedDB
      void d.getAllKeys("kv").then(async (keys) => {
        map.clear();
        const values = await Promise.all(keys.map((k) => d.get("kv", k)));
        keys.forEach((k, i) => values[i] != null && map.set(k, values[i]!));
        notify(null);
      });
      return;
    }
    if (m.value === null) map.delete(m.key);
    else map.set(m.key, m.value);
    notify(m.key);
  });

  const persist = (key: string, value: string | null) => {
    const op = value === null ? d.delete("kv", key) : d.put("kv", value, key);
    op.catch((err) => console.error("[pdf-reader] IndexedDB write failed", key, err));
    channel?.postMessage({ key, value } satisfies Msg);
  };

  mirrorThemeToIndexedDB(map, persist);

  return {
    get: (key) => map.get(key) ?? null,
    set(key, value) {
      if (map.get(key) === value) return;
      map.set(key, value);
      persist(key, value);
    },
    remove(key) {
      if (!map.has(key)) return;
      map.delete(key);
      persist(key, null);
    },
    keys: (prefix = "") => [...map.keys()].filter((k) => k.startsWith(prefix)),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Forget keys already deleted from IndexedDB (used when a book is removed). */
    removeMany(keys) {
      keys.forEach((k) => map.delete(k));
      channel?.postMessage({ key: null } satisfies Msg);
      notify(null);
    },
  };
}

/**
 * zreader's theme goes through next-themes, which only speaks localStorage.
 * Keep IndexedDB as the source of truth: seed localStorage from it on boot and
 * copy every theme change back.
 */
const THEME_KEY = "zr:v1:theme";
function mirrorThemeToIndexedDB(map: Map<string, string>, persist: (k: string, v: string | null) => void) {
  try {
    const saved = map.get(THEME_KEY);
    if (saved) localStorage.setItem(THEME_KEY, saved);
    const sync = () => {
      const v = localStorage.getItem(THEME_KEY);
      if (v && v !== map.get(THEME_KEY)) {
        map.set(THEME_KEY, v);
        persist(THEME_KEY, v);
      }
    };
    new MutationObserver(sync).observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
    // "system" can be picked without the class changing; catch it when the page is hidden
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pagehide", sync);
  } catch {
    /* localStorage blocked: next-themes falls back to the default theme */
  }
}
