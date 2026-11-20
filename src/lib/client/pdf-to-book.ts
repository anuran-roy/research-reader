/**
 * PDF -> zreader book, entirely in the browser (pdf.js, no network, no LLM).
 *
 * 1. Pull positioned text from every page and rebuild lines.
 * 2. Drop running headers/footers and bare page numbers.
 * 3. Read the PDF outline (its table of contents), resolve every entry to a
 *    page + y position, and cut the line stream at those positions, so a
 *    chapter that starts halfway down a page is split there, not at the page.
 * 4. Rebuild paragraphs, lists and headings, then emit sanitized-by-construction
 *    HTML with zreader's own block ids baked in.
 * If the outline is missing or unusable, the whole PDF becomes one chapter.
 */
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import { createBlockIdAllocator, createSlugger, hashString, normalizeBlockText, type BookMeta, type ChapterMeta } from "zreader";

export interface ParsedChapter {
  meta: ChapterMeta;
  html: string;
  contentHash: string;
}
export interface ParsedBook {
  meta: Omit<BookMeta, "id">;
  chapters: ParsedChapter[];
  pageCount: number;
  strategy: "outline" | "single";
}
export type ParseProgress = (phase: "text" | "outline" | "build", done: number, total: number) => void;

// ---------------------------------------------------------------- text → lines

interface Line {
  page: number;
  y: number; // baseline, PDF units (bigger = higher on the page)
  x: number;
  size: number;
  text: string;
}

function itemSize(it: TextItem) {
  const [a, b, c, d] = it.transform as number[];
  return Math.max(Math.hypot(c, d), Math.hypot(a, b), it.height || 0) || 10;
}

function pageLines(items: TextItem[], page: number): Line[] {
  const rows: { y: number; size: number; parts: { x: number; end: number; str: string; size: number }[] }[] = [];
  for (const it of items) {
    if (!it.str || it.dir === "ttb") continue;
    const size = itemSize(it);
    const x = it.transform[4] as number;
    const y = it.transform[5] as number;
    let row = rows.find((r) => Math.abs(r.y - y) <= Math.min(r.size, size) * 0.45);
    if (!row) rows.push((row = { y, size, parts: [] }));
    row.size = Math.max(row.size, size);
    row.parts.push({ x, end: x + it.width, str: it.str, size });
  }
  rows.sort((a, b) => b.y - a.y);
  const out: Line[] = [];
  for (const r of rows) {
    r.parts.sort((a, b) => a.x - b.x);
    let text = "";
    let prevEnd = -Infinity;
    for (const p of r.parts) {
      const gap = p.x - prevEnd;
      if (text && gap > p.size * 0.18 && !/\s$/.test(text) && !/^\s/.test(p.str)) text += " ";
      text += p.str;
      prevEnd = p.end;
    }
    text = text
      .replace(/\s+/g, " ")
      .trim()
      // TeX/Symbol fonts often map the bullet glyph to a control or private-use char
      .replace(/^[\p{Cc}\p{Co}](?=\s)/u, "•")
      .replace(/[\p{Cc}\p{Co}]/gu, "");
    if (text) out.push({ page, y: r.y, x: r.parts[0].x, size: r.size, text });
  }
  return out;
}

const PAGE_NUMBER = /^(?:page\s+)?(?:\d{1,4}|[ivxlcdm]{1,7})(?:\s*(?:of|\/)\s*\d{1,4})?$/i;
const shape = (t: string) => t.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();

/**
 * Remove lines that repeat at the top or bottom of many pages, and bare page
 * numbers. Large lines are kept: those are chapter headings, not running heads.
 */
function stripFurniture(pages: Line[][], bodySize: number): Line[][] {
  const edge = (ls: Line[]) => [...ls.slice(0, 2), ...ls.slice(-2)];
  const counts = new Map<string, number>();
  for (const ls of pages) for (const s of new Set(edge(ls).map((l) => shape(l.text)))) counts.set(s, (counts.get(s) ?? 0) + 1);
  const minRepeats = Math.max(3, Math.ceil(pages.length * 0.3));

  // Running heads that change per chapter ("4  CHAPTER 1. INTRODUCTION") still
  // carry the printed page number, which rises with the PDF page index by a
  // constant offset. Find that offset, then drop edge lines that match it.
  const pageNo = (t: string) => {
    const m = /^(\d{1,4})\s+\S/.exec(t) ?? /\S\s+(\d{1,4})$/.exec(t);
    return m ? Number(m[1]) : null;
  };
  const offsets = new Map<number, number>();
  pages.forEach((ls, i) => {
    for (const off of new Set(edge(ls).map((l) => pageNo(l.text)).filter((n): n is number => n !== null).map((n) => n - i)))
      offsets.set(off, (offsets.get(off) ?? 0) + 1);
  });
  const [bestOffset, hits] = [...offsets].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
  const offset = hits >= Math.max(3, pages.length * 0.25) ? bestOffset : null;

  return pages.map((ls, i) => {
    const edges = new Set(edge(ls));
    return ls.filter((l) => {
      if (!edges.has(l)) return true;
      if (PAGE_NUMBER.test(l.text)) return false;
      if (offset !== null && pageNo(l.text) === i + offset && l.text.length <= 120) return false;
      if (l.size >= bodySize * 1.25) return true;
      return pages.length < 4 || (counts.get(shape(l.text)) ?? 0) < minRepeats;
    });
  });
}

// ---------------------------------------------------------------- outline

interface Mark {
  title: string;
  depth: number; // -1 = part divider (boundary only), 0 = chapter, 1/2 = sections inside it
  page: number;
  top: number | null; // null = top of page
  part?: string;
}

type OutlineNode = Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>[number];

async function resolveDest(doc: PDFDocumentProxy, dest: OutlineNode["dest"]): Promise<{ page: number; top: number | null } | null> {
  try {
    const explicit = typeof dest === "string" ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(explicit) || explicit.length === 0) return null;
    const ref = explicit[0];
    const page = typeof ref === "number" ? ref : await doc.getPageIndex(ref);
    const kind = explicit[1]?.name as string | undefined;
    let top: number | null = null;
    if (kind === "XYZ" && typeof explicit[3] === "number") top = explicit[3];
    else if ((kind === "FitH" || kind === "FitBH") && typeof explicit[2] === "number") top = explicit[2];
    else if (kind === "FitR" && typeof explicit[5] === "number") top = explicit[5];
    return { page, top };
  } catch {
    return null;
  }
}

const PART = /^(?:(?:part|book|unit|volume)\s+(?:[0-9]+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten)\b|[IVXLC]+[.:]?\s+\S)/i;
const ROMAN_PREFIX = /^[IVXLC]+[.:]?\s+\S/; // LaTeX/hyperref writes parts as "II Going Further"
const isPartTitle = (t: string) => PART.test(t) && (!/^[ivxlc]/i.test(t) || /^(part|book|unit|volume)/i.test(t) || ROMAN_PREFIX.test(t));
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

async function outlineMarks(doc: PDFDocumentProxy): Promise<Mark[]> {
  let roots = ((await doc.getOutline()) ?? []).filter((n) => clean(n.title));
  // A single root (usually the book's own title) wrapping everything: descend.
  while (roots.length === 1 && roots[0].items?.length) roots = roots[0].items;
  if (roots.length < 2) return [];

  // "Part I > Chapter 1…" books: chapters are the children, the part is a label.
  const partLike = roots.filter((n) => isPartTitle(clean(n.title)) && n.items?.length);
  const usesParts = partLike.length >= 2 && partLike.length >= roots.length * 0.3;

  const marks: Mark[] = [];
  const walk = async (nodes: OutlineNode[], depth: number, part?: string) => {
    for (const n of nodes) {
      const title = clean(n.title);
      if (!title) continue;
      if (depth === 0 && usesParts && isPartTitle(title) && n.items?.length) {
        const pos = await resolveDest(doc, n.dest);
        if (pos) marks.push({ title, depth: -1, ...pos }); // the part's title page ends the previous chapter
        await walk(n.items, 0, title);
        continue;
      }
      const pos = await resolveDest(doc, n.dest);
      if (pos) marks.push({ title, depth, part, ...pos });
      if (depth < 2 && n.items?.length) await walk(n.items, depth + 1, part);
    }
  };
  await walk(roots, 0);

  // Document order, and drop duplicates pointing at the same spot.
  const topOf = (m: Mark) => m.top ?? 1e9;
  marks.sort((a, b) => a.page - b.page || topOf(b) - topOf(a));
  const seen = new Set<string>();
  const unique = marks.filter((m) => {
    const k = `${m.depth <= 0 ? 0 : 1}|${m.page}|${Math.round(m.top ?? -1)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return unique.filter((m) => m.depth === 0).length >= 2 ? unique : [];
}

/** Is `line` at or after the mark's position? */
function atOrAfter(line: Line, m: Mark) {
  if (line.page !== m.page) return line.page > m.page;
  return m.top == null || line.y <= m.top + line.size * 0.5;
}
/** Is mark `a` at or after mark `b`? */
function markAfter(a: Mark, b: Mark) {
  if (a.page !== b.page) return a.page > b.page;
  return b.top == null || (a.top != null && a.top <= b.top);
}

// ---------------------------------------------------------------- lines → HTML

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const BULLET = /^([•◦▪▫●○■□‣⁃∙·*–—-]|\(?\d{1,3}[.)]|\(?[a-z][.)])\s+/i;
const looseKey = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

type Block = { tag: "p" | "h2" | "h3" | "li"; text: string; ordered?: boolean };

function median(xs: number[]) {
  if (!xs.length) return 10;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

const LEADER = /(?:\s?\.){4,}\s*(\S+)$/; // "Section . . . . . 12"
const tidy = (t: string) => t.replace(LEADER, " · $1");

function joinLines(a: string, b: string) {
  // de-hyphenate "infor-\nmation", keep real hyphens before capitals/digits
  if (/[\p{L}]-$/u.test(a) && /^[\p{Ll}]/u.test(b)) return a.slice(0, -1) + b;
  return `${a} ${b}`;
}

/**
 * Indices of the printed line(s) that spell `title`, starting within a few
 * lines of `from` (outline positions are often a little off). Handles titles
 * printed over two or three lines, e.g. "Chapter 3" / "The Hard Part".
 */
const NUMBERING = /^(?:\d+(?:\.\d+)*|[A-Z](?:\.\d+)+)\.?\s+/; // "1.2 ", "A.1 "
export const LABEL_LINE = /^(chapter|appendix|part|lesson|module)\s+([0-9]+|[a-z]|[ivxlcdm]+)$/i;

function findTitleLines(lines: Line[], from: number, title: string): number[] | null {
  const want = looseKey(title.replace(NUMBERING, ""));
  if (!want) return null;
  for (let s = Math.max(0, from - 2); s < Math.min(lines.length, from + 8); s++) {
    let acc = "";
    const idx: number[] = [];
    // a "Chapter 3" line printed above the title belongs to the heading too
    if (s > 0 && LABEL_LINE.test(lines[s - 1].text) && !LABEL_LINE.test(title)) idx.push(s - 1);
    for (let j = s; j < Math.min(lines.length, s + 4); j++) {
      const k = looseKey(j === s ? lines[j].text.replace(NUMBERING, "") : lines[j].text);
      if (!k) break;
      acc += k;
      idx.push(j);
      if (acc === want || (acc.startsWith(want) && acc.length - want.length <= 3)) return idx;
      if (!want.startsWith(acc)) break;
    }
  }
  return null;
}

function linesToBlocks(lines: Line[], sections: Mark[], bodySize: number, chapterTitle?: string): Block[] {
  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const g = lines[i - 1].y - lines[i].y;
    if (lines[i].page === lines[i - 1].page && g > 0) gaps.push(g);
  }
  const lineGap = median(gaps) || bodySize * 1.2;

  // Where each outline section heading goes, and which printed lines it replaces.
  const skip = new Set<number>();
  const headingAt = new Map<number, Block[]>();
  const place = (i: number, b: Block) => headingAt.set(i, [...(headingAt.get(i) ?? []), b]);
  if (chapterTitle) findTitleLines(lines, 0, chapterTitle)?.forEach((i) => skip.add(i));
  let cursor = 0;
  const trailing: Block[] = [];
  for (const s of sections) {
    const block: Block = { tag: s.depth <= 1 ? "h2" : "h3", text: s.title };
    let i = lines.findIndex((l, j) => j >= cursor && atOrAfter(l, s));
    if (i < 0) {
      trailing.push(block);
      continue;
    }
    const printed = findTitleLines(lines, i, s.title)?.filter((j) => !skip.has(j));
    if (printed?.length) {
      i = printed[0];
      printed.forEach((j) => skip.add(j));
    }
    place(i, block);
    cursor = i;
  }

  const blocks: Block[] = [];
  let para: Block | null = null;
  let prev: Line | null = null;
  const flush = () => {
    if (para && para.text.trim()) blocks.push(para);
    para = null;
  };

  lines.forEach((line, i) => {
    const heads = headingAt.get(i);
    if (heads) {
      flush();
      blocks.push(...heads);
      prev = null;
    }
    if (skip.has(i)) {
      prev = line;
      return;
    }

    const isHeading = line.size >= bodySize * 1.25 && line.text.length <= 120 && !/[.,;:]$/.test(line.text);
    if (isHeading) {
      const last = blocks[blocks.length - 1];
      const p = prev as Line | null;
      // multi-line heading: same size, directly below the previous one
      if (!para && last && (last.tag === "h2" || last.tag === "h3") && !heads && p && p.page === line.page && Math.abs(p.size - line.size) < 0.5 && p.y - line.y < line.size * 1.8) {
        last.text += ` ${line.text}`;
      } else {
        flush();
        blocks.push({ tag: line.size >= bodySize * 1.6 ? "h2" : "h3", text: line.text });
      }
      prev = line;
      return;
    }

    const bullet = BULLET.exec(line.text);
    const pv = prev as Line | null;
    const pa = para as Block | null;
    const gap = pv && pv.page === line.page ? pv.y - line.y : 0;
    const newBlock =
      !pa ||
      !!bullet ||
      gap > lineGap * 1.45 ||
      LEADER.test(line.text) ||
      LEADER.test(pv?.text ?? "") ||
      (pv != null && Math.abs(pv.size - line.size) > bodySize * 0.15) ||
      (pv != null && pv.page !== line.page && /[.!?:"”)]$/.test(pa.text) && /^[\p{Lu}\d"“(]/u.test(line.text)) ||
      (pv != null && pv.page === line.page && line.x - pv.x > bodySize * 1.2 && /[.!?:"”]$/.test(pa.text));

    if (newBlock) {
      flush();
      para = bullet
        ? { tag: "li", text: tidy(line.text.slice(bullet[0].length)), ordered: /\d/.test(bullet[1]) }
        : { tag: "p", text: tidy(line.text) };
    } else {
      pa!.text = joinLines(pa!.text, tidy(line.text));
    }
    prev = line;
  });
  flush();
  return [...blocks, ...trailing];
}

function blocksToHtml(blocks: Block[]): string {
  const allocate = createBlockIdAllocator();
  const slugger = createSlugger();
  const out: string[] = [];
  let list: "ul" | "ol" | null = null;
  for (const b of blocks) {
    const text = normalizeBlockText(b.text);
    if (!text) continue;
    const want = b.tag === "li" ? (b.ordered ? "ol" : "ul") : null;
    if (list && list !== want) {
      out.push(`</${list}>`);
      list = null;
    }
    if (want && !list) out.push(`<${(list = want)}>`);
    const idAttr = b.tag === "h2" || b.tag === "h3" ? ` id="${esc(slugger.slug(text))}"` : "";
    out.push(`<${b.tag}${idAttr} data-block-id="${allocate(b.tag, text)}">${esc(text)}</${b.tag}>`);
  }
  if (list) out.push(`</${list}>`);
  return out.join("\n");
}

// ---------------------------------------------------------------- chapter meta

const LABEL = /^(chapter|appendix|lesson|module)\s+([0-9]+|[a-z]|[ivxlcdm]+)\b[\s:.\-–—]*(.*)$/i;

function chapterMeta(title: string, order: number, part?: string): ChapterMeta {
  const m = LABEL.exec(title);
  const kind = m?.[1] ? m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() : "";
  const meta: ChapterMeta = {
    id: `${String(order + 1).padStart(3, "0")}-${slug(m?.[3] || title) || "chapter"}`,
    title: m?.[3] ? clean(m[3]) : title,
    order,
  };
  if (m) {
    meta.label = `${kind} ${m[2].toUpperCase()}`;
    meta.number = m[2].toUpperCase();
  }
  if (part) meta.part = part;
  return meta;
}

const slug = (s: string) =>
  s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);

// ---------------------------------------------------------------- main

export async function pdfToBook(doc: PDFDocumentProxy, fileName: string, onProgress?: ParseProgress): Promise<ParsedBook> {
  const pageCount = doc.numPages;
  const rawPages: Line[][] = [];
  for (let i = 1; i <= pageCount; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    rawPages.push(pageLines(content.items.filter((x): x is TextItem => "str" in x), i - 1));
    page.cleanup();
    onProgress?.("text", i, pageCount);
  }
  const raw = rawPages.flat();
  const bodySize = median(raw.filter((l) => l.text.length > 40).map((l) => Math.round(l.size * 2) / 2)) || median(raw.map((l) => l.size));
  const lines = stripFurniture(rawPages, bodySize).flat();

  onProgress?.("outline", 0, 1);
  const marks = await outlineMarks(doc).catch(() => [] as Mark[]);
  onProgress?.("outline", 1, 1);

  const info = (await doc.getMetadata().catch(() => null))?.info as Record<string, unknown> | undefined;
  const fallbackTitle = fileName.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").trim() || "Untitled PDF";
  const title = (typeof info?.Title === "string" && clean(info.Title)) || fallbackTitle;
  const authors =
    typeof info?.Author === "string" && clean(info.Author)
      ? clean(info.Author).split(/\s*(?:;|&|\band\b|,(?=\s*\p{Lu}[^,]*\s\p{Lu}))\s*/u).filter(Boolean)
      : [];
  const subject = typeof info?.Subject === "string" ? clean(info.Subject) : "";

  type Draft = { meta: ChapterMeta; lines: Line[]; sections: Mark[]; chapterTitle?: string };
  const drafts: Draft[] = [];

  if (marks.length) {
    const bounds = marks.filter((m) => m.depth <= 0);
    // Line index where each chapter starts: the outline position, snapped to the
    // printed title when it can be found nearby (outline tops are often a bit high).
    const starts: number[] = [];
    bounds.forEach((m, i) => {
      let at = lines.findIndex((l) => atOrAfter(l, m));
      if (at < 0) at = lines.length;
      const printed = findTitleLines(lines, at, m.title);
      if (printed) at = printed[0];
      starts.push(Math.max(at, i ? starts[i - 1] : 0));
    });
    const front = lines.slice(0, starts[0]);
    if (front.some((l) => l.text.length > 2)) {
      drafts.push({ meta: { id: "000-front-matter", title: "Front matter", order: 0, number: "·" }, lines: front, sections: [] });
    }
    bounds.forEach((m, i) => {
      if (m.depth < 0) return; // part title page: not a chapter of its own
      const next = bounds[i + 1];
      const own = lines.slice(starts[i], i + 1 < starts.length ? starts[i + 1] : lines.length);
      const sections = marks.filter((s) => s.depth > 0 && markAfter(s, m) && (!next || !markAfter(s, next)));
      const meta = chapterMeta(m.title, drafts.length, m.part);
      const printedLabel = own[0] && LABEL_LINE.exec(own[0].text);
      if (!meta.label && printedLabel) {
        meta.label = `${printedLabel[1][0].toUpperCase()}${printedLabel[1].slice(1).toLowerCase()} ${printedLabel[2].toUpperCase()}`;
        meta.number = printedLabel[2].toUpperCase();
      }
      drafts.push({ meta, lines: own, sections, chapterTitle: m.title });
    });
  }

  const usable = drafts.filter((d) => d.lines.length || d.sections.length);
  const strategy: ParsedBook["strategy"] = usable.length >= 2 ? "outline" : "single";
  const finalDrafts: Draft[] =
    strategy === "outline"
      ? usable.map((d, i) => ({
          ...d,
          meta: { ...d.meta, order: i, id: d.meta.id.replace(/^\d{3}/, String(i + 1).padStart(3, "0")) },
        }))
      : [{ meta: { id: "001-full-text", title, order: 0, label: "Full document" }, lines, sections: [] }];

  const chapters: ParsedChapter[] = finalDrafts.map((d, i) => {
    let html = blocksToHtml(linesToBlocks(d.lines, d.sections, bodySize, d.chapterTitle));
    if (!html) {
      html = `<p>This part of the PDF has no extractable text. It may be a scanned image; zreader can only show text that the PDF stores as text.</p>`;
    }
    onProgress?.("build", i + 1, finalDrafts.length);
    return { meta: d.meta, html, contentHash: hashString(html) };
  });

  return {
    meta: {
      title,
      authors,
      subtitle: subject || undefined,
      description: `${pageCount}-page PDF${strategy === "single" ? " · no usable table of contents, shown as one chapter" : ""}`,
      chapters: chapters.map((c) => c.meta),
    },
    chapters,
    pageCount,
    strategy,
  };
}
