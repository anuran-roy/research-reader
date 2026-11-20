// Packs pdf.js CMaps and standard fonts into two JSON files in public/pdfjs, so
// CJK and non-embedded-font PDFs extract correctly with no network request and
// from hosts that only serve common file types. Also ships the worker as .js.
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const root = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
rmSync("public/pdfjs", { recursive: true, force: true });
mkdirSync("public/pdfjs", { recursive: true });

for (const [dir, out, ext] of [
  ["cmaps", "cmaps.json", /\.bcmap$/],
  ["standard_fonts", "standard-fonts.json", /\.(pfb|ttf)$/],
]) {
  const pack = {};
  for (const f of readdirSync(join(root, dir))) if (ext.test(f)) pack[f] = readFileSync(join(root, dir, f)).toString("base64");
  writeFileSync(join("public/pdfjs", out), JSON.stringify(pack));
}
cpSync(join(root, "build/pdf.worker.min.mjs"), "public/pdfjs/pdf.worker.min.js");
console.log("pdf.js assets packed into public/pdfjs");
