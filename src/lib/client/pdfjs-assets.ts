/**
 * pdf.js asks for CMaps and standard fonts by file name. We ship them packed
 * into two JSON files (public/pdfjs/*.json) and unpack on demand, entirely
 * from the app's own files.
 */
const base = (file: string) => new URL(`/pdfjs/${file}`, document.baseURI).href;
const packs = new Map<string, Promise<Record<string, string>>>();

function pack(file: string) {
  let p = packs.get(file);
  if (!p) {
    p = fetch(base(file)).then((r) => {
      if (!r.ok) throw new Error(`${file}: HTTP ${r.status}`);
      return r.json() as Promise<Record<string, string>>;
    });
    p.catch(() => packs.delete(file));
    packs.set(file, p);
  }
  return p;
}

const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/** Drop-in for pdf.js's `BinaryDataFactory` option. */
export class PackedBinaryDataFactory {
  constructor(_opts: unknown) {}
  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const file = kind === "cMapUrl" ? "cmaps.json" : kind === "standardFontDataUrl" ? "standard-fonts.json" : null;
    if (!file) throw new Error(`pdf.js asked for unsupported ${kind} data: ${filename}`);
    const data = (await pack(file))[filename];
    if (!data) throw new Error(`pdf.js data not found: ${filename}`);
    return fromBase64(data);
  }
}
