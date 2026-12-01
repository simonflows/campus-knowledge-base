import { parentPort, workerData } from "node:worker_threads";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";
import { SaxesParser } from "saxes";

const textLimit = 60_000;
const xmlLimit = 4 * 1024 * 1024;
const excerptLimit = 24;
const wordNamespaces = new Set([
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
]);
const excerpts = [];
let characters = 0;
let truncated = false;

function reject(code = "invalid_document") {
  throw Object.assign(new Error(), { code });
}

function addFragment(input, position, base = 0) {
  characters += input.length;
  if (characters > textLimit) reject("document_limit");
  if (/[^\P{Cc}\t\r\n]/u.test(input)) reject();
  for (const match of input.matchAll(/[\s\S]{1,2500}/gu)) {
    const piece = match[0];
    const quote = piece.trim();
    if (!quote) continue;
    if (excerpts.length === excerptLimit) {
      truncated = true;
      break;
    }
    const start = base + match.index + piece.length - piece.trimStart().length;
    excerpts.push({
      id: "excerpt-" + (excerpts.length + 1),
      quote,
      locator: { ...position, start, end: start + quote.length },
    });
  }
}

function wordParts(bytes) {
  // Read only exact package parts. Bounds are checked by Zlib even when ZIP metadata lies.
  const endSignature = Buffer.from([80, 75, 5, 6]);
  const end = bytes.lastIndexOf(endSignature);
  if (
    end < 0 ||
    bytes.length < end + 22 ||
    end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length ||
    bytes.readUInt16LE(end + 4) ||
    bytes.readUInt16LE(end + 6)
  )
    reject();
  const entries = bytes.readUInt16LE(end + 10);
  if (!entries || entries > 2_000 || entries !== bytes.readUInt16LE(end + 8))
    reject();
  let cursor = bytes.readUInt32LE(end + 16);
  if (cursor + bytes.readUInt32LE(end + 12) !== end) reject();
  const parts = new Map();
  for (let i = 0; i < entries; i++) {
    if (cursor + 46 > end || bytes.readUInt32LE(cursor) !== 0x02014b50)
      reject();
    const flags = bytes.readUInt16LE(cursor + 8);
    if (flags & 65) reject();
    const method = bytes.readUInt16LE(cursor + 10);
    const compressed = bytes.readUInt32LE(cursor + 20);
    const size = bytes.readUInt32LE(cursor + 24);
    const nameSize = bytes.readUInt16LE(cursor + 28);
    const offset = bytes.readUInt32LE(cursor + 42);
    const name = bytes.toString("utf8", cursor + 46, cursor + 46 + nameSize);
    const centralStart = cursor;
    cursor +=
      46 +
      nameSize +
      bytes.readUInt16LE(cursor + 30) +
      bytes.readUInt16LE(cursor + 32);
    if (cursor > end || /(?:^|\/)vbaProject\.bin$/iu.test(name)) reject();
    if (name !== "[Content_Types].xml" && name !== "word/document.xml")
      continue;
    if (
      parts.has(name) ||
      size > xmlLimit ||
      offset + 30 > centralStart ||
      bytes.readUInt32LE(offset) !== 0x04034b50 ||
      flags !== bytes.readUInt16LE(offset + 6) ||
      method !== bytes.readUInt16LE(offset + 8)
    )
      reject();
    const localNameSize = bytes.readUInt16LE(offset + 26);
    const start = offset + 30 + localNameSize + bytes.readUInt16LE(offset + 28);
    if (
      start + compressed > centralStart ||
      name !== bytes.toString("utf8", offset + 30, offset + 30 + localNameSize)
    )
      reject();
    const segment = bytes.subarray(start, start + compressed);
    const raw =
      method === 0
        ? segment
        : method === 8
          ? inflateRawSync(segment, { maxOutputLength: xmlLimit })
          : reject();
    if (raw.length !== size) reject();
    // CRC is defined over raw payload; prevents admitting corrupted stored parts.
    const expected = bytes.readUInt32LE(centralStart + 16);
    if (crc32(raw) !== expected) reject();
    parts.set(name, new TextDecoder("utf-8", { fatal: true }).decode(raw));
  }
  if (cursor !== end || parts.size !== 2) reject();
  return parts;
}

function parseXml(xml, open, close = () => {}, onText = () => {}) {
  const parser = new SaxesParser({ xmlns: true });
  let depth = 0;
  parser.on("doctype", () => reject());
  parser.on("error", () => reject());
  parser.on("opentag", (tag) => {
    if (++depth > 100) reject();
    open(tag, depth);
  });
  parser.on("closetag", (tag) => close(tag, depth--));
  parser.on("text", onText);
  parser.on("cdata", onText);
  parser.write(xml).close();
}

function extractWord(bytes) {
  const parts = wordParts(bytes);
  let documentType = false;
  parseXml(parts.get("[Content_Types].xml"), ({ local, attributes }) => {
    if (
      local === "Override" &&
      attributes.PartName?.value === "/word/document.xml"
    ) {
      if (
        documentType ||
        attributes.ContentType?.value !==
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"
      )
        reject();
      documentType = true;
    }
  });
  if (!documentType) reject();
  let paragraphIndex = 0;
  let tableIndex = 0;
  let bodyDepth = 0;
  let paragraph;
  let textDepth = 0;
  const tables = [];
  parseXml(
    parts.get("word/document.xml"),
    ({ uri, local }, depth) => {
      if (depth === 1 && (!wordNamespaces.has(uri) || local !== "document"))
        reject();
      if (!wordNamespaces.has(uri)) return;
      if (local === "body" && depth === 2) bodyDepth = depth;
      if (!bodyDepth) return;
      const table = tables.at(-1);
      if (local === "tbl")
        tables.push({
          index: ++tableIndex,
          row: 0,
          column: 0,
          cell: undefined,
        });
      if (table && local === "tr") {
        table.row += 1;
        table.column = 0;
      }
      if (table && local === "tc") {
        table.column += 1;
        table.cell = [];
      }
      if (local === "p" && !paragraph)
        paragraph = { depth, text: [], cell: table?.cell };
      if (paragraph && local === "t") textDepth = depth;
      if (paragraph && local === "tab") paragraph.text.push("\t");
      if (paragraph && (local === "br" || local === "cr"))
        paragraph.text.push("\n");
    },
    ({ uri, local }, depth) => {
      if (!bodyDepth || !wordNamespaces.has(uri)) return;
      const table = tables.at(-1);
      if (textDepth === depth) textDepth = 0;
      if (local === "p" && paragraph?.depth === depth) {
        const value = paragraph.text.join("");
        if (paragraph.cell) paragraph.cell.push(value);
        else addFragment(value, { type: "paragraph", index: ++paragraphIndex });
        paragraph = undefined;
      }
      if (local === "tc" && table?.cell) {
        addFragment(table.cell.join("\n"), {
          type: "cell",
          index: table.index,
          row: table.row,
          column: table.column,
        });
        table.cell = undefined;
      }
      if (local === "tbl") tables.pop();
      if (local === "body" && bodyDepth === depth) bodyDepth = 0;
    },
    (text) => {
      if (paragraph && textDepth) paragraph.text.push(text);
    }
  );
}

async function extractPdf(bytes) {
  if (!/%%EOF\s*$/u.test(bytes.subarray(-1024).toString("latin1"))) reject();
  const { getDocument, PasswordResponses } =
    await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdfAssets = dirname(
    createRequire(import.meta.url).resolve("pdfjs-dist/package.json")
  );
  // PDF.js validates a slash suffix and passes the resulting path string to fs.readFile.
  const assetPath = (directory) =>
    join(pdfAssets, directory).replaceAll("\\", "/") + "/";
  const task = getDocument({
    data: new Uint8Array(bytes),
    stopAtErrors: true,
    useSystemFonts: false,
    disableFontFace: true,
    disableAutoFetch: true,
    disableStream: true,
    useWorkerFetch: false,
    verbosity: 0,
    maxImageSize: 1_000_000,
    canvasMaxAreaInBytes: 4_000_000,
    isOffscreenCanvasSupported: false,
    cMapUrl: assetPath("cmaps"),
    standardFontDataUrl: assetPath("standard_fonts"),
    wasmUrl: assetPath("wasm"),
  });
  let document;
  try {
    document = await task.promise;
  } catch (error) {
    if (
      error?.code === PasswordResponses.NEED_PASSWORD ||
      error?.code === PasswordResponses.INCORRECT_PASSWORD
    )
      reject();
    throw error;
  }
  try {
    if (await document.getPermissions()) reject();
    if (document.numPages > 30) reject("document_limit");
    for (let index = 1; index <= document.numPages; index++) {
      const page = await document.getPage(index);
      const { items } = await page.getTextContent({
        disableNormalization: true,
      });
      const text = items
        .flatMap((item) =>
          "str" in item ? [item.str + (item.hasEOL ? "\n" : "")] : []
        )
        .join("");
      for (const line of text.matchAll(/[^\n]+\n?|\n/gu))
        addFragment(line[0], { type: "page", index }, line.index);
      page.cleanup();
    }
    if (!excerpts.length) reject("scan_required");
    return document.numPages;
  } finally {
    await task.destroy();
  }
}

async function extract({ format, input }) {
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  let pages;
  if (format === "docx") extractWord(bytes);
  if (format === "pdf") pages = await extractPdf(bytes);
  if (format === "txt") {
    const unicode = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const lines = unicode.split(/\r\n|\n|\r/u);
    for (const [index, line] of lines.entries())
      addFragment(line, { type: "line", index: index + 1 });
  }
  if (!excerpts.length) reject("empty_document");
  return { excerpts, characters, truncated, pages };
}

try {
  parentPort.postMessage({ result: await extract(workerData) });
} catch (error) {
  const code = ["document_limit", "scan_required", "empty_document"].includes(
    error?.code
  )
    ? error.code
    : "invalid_document";
  parentPort.postMessage({ code });
}
