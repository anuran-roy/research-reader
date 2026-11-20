import { pdfToBook, type ParseProgress } from "./pdf-to-book";
import { PackedBinaryDataFactory } from "./pdfjs-assets";
import { db, getFile, saveBook, type StoredBook } from "./db";

async function sha256(buf: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type ImportResult = { book: StoredBook; existed: boolean };

/**
 * Parse a PDF into chapters in the browser and store everything in IndexedDB.
 * The id comes from the file's bytes, so re-uploads keep their notes.
 */
export async function importPdf(file: File, onProgress?: ParseProgress): Promise<ImportResult> {
  // pdf.js touches browser globals at import time: load it only here, on the client
  const { GlobalWorkerOptions, getDocument } = await import("pdfjs-dist");
  GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.js"; // served from public/, no CDN

  const buf = await file.arrayBuffer();
  const id = `pdf-${(await sha256(buf)).slice(0, 16)}`;
  const existing = await (await db()).get("books", id);
  if (existing && (await getFile(id))) return { book: existing, existed: true };

  const task = getDocument({
    data: new Uint8Array(buf.slice(0)),
    cMapUrl: new URL("/pdfjs/cmaps/", document.baseURI).href,
    cMapPacked: true,
    standardFontDataUrl: new URL("/pdfjs/standard_fonts/", document.baseURI).href,
    useWorkerFetch: false,
    BinaryDataFactory: PackedBinaryDataFactory,
    useWasm: false,
  });
  const doc = await task.promise;
  try {
    const parsed = await pdfToBook(doc, file.name, onProgress);
    const book: StoredBook = {
      id,
      ...parsed.meta,
      createdAt: new Date().toISOString(),
      fileName: file.name,
      fileSize: file.size,
      pageCount: parsed.pageCount,
      strategy: parsed.strategy,
    };
    await saveBook(
      book,
      parsed.chapters.map((c) => ({ chapterId: c.meta.id, html: c.html, contentHash: c.contentHash })),
      new Blob([buf], { type: "application/pdf" }),
    );
    return { book, existed: false };
  } finally {
    await task.destroy();
  }
}
