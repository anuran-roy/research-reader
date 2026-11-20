import { readFileSync } from "node:fs";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { pdfToBook } from "../src/lib/client/pdf-to-book.ts";

for (const f of process.argv.slice(2)) {
  const data = new Uint8Array(readFileSync(f));
  const doc = await getDocument({ data, useSystemFonts: true }).promise;
  const book = await pdfToBook(doc, f.split("/").pop()!);
  console.log(`\n=== ${f}: ${book.strategy}, ${book.pageCount}p, "${book.meta.title}" by ${JSON.stringify(book.meta.authors)}`);
  for (const c of book.chapters) {
    const heads = [...c.html.matchAll(/<(h[23])[^>]*>([^<]*)</g)].map((m) => `${m[1]}:${m[2]}`);
    const paras = (c.html.match(/<p /g) || []).length, lis = (c.html.match(/<li /g) || []).length;
    console.log(`- [${c.meta.id}] ${c.meta.part ? c.meta.part + " / " : ""}${c.meta.label ?? ""} | ${c.meta.title} | p=${paras} li=${lis} | ${heads.join(", ")}`);
    if (process.env.SHOW) console.log(c.html.slice(0, +process.env.SHOW));
  }
}
