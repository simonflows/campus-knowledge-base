import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { zipSync, strToU8 } from "fflate";
import {
  extractImportDocument,
  importFileBytes,
} from "../lib/editor-import-parser";

const text = (value: string) => Buffer.from(value);
const word = (xml: string) =>
  zipSync({
    "[Content_Types].xml": strToU8(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
    ),
    "word/document.xml": strToU8(
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${xml}</w:body></w:document>`
    ),
  });

function pdf(content: string, pages = 1) {
  const kids = Array.from(
    { length: pages },
    (_, index) => `${5 + index} 0 R`
  ).join(" ");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages} /Kids [${kids}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ...Array.from(
      { length: pages },
      () =>
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>"
    ),
  ];
  let bytes = "%PDF-1.4\n";
  const offsets = ["0000000000 65535 f "];
  for (const [index, object] of objects.entries()) {
    offsets.push(`${String(bytes.length).padStart(10, "0")} 00000 n `);
    bytes += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  return text(
    `${bytes}xref\n0 ${offsets.length}\n${offsets.join("\n")}\ntrailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${bytes.length}\n%%EOF\n`
  );
}

test("UTF-8 TXT retains exact quotes and line positions", async () => {
  const bytes = text("  Проект А\r\n\r\nДата неизвестна");
  const result = await extractImportDocument("test.txt", "text/plain", bytes);
  assert.equal(result.sha256, createHash("sha256").update(bytes).digest("hex"));
  assert.deepEqual(
    result.excerpts.map(({ quote, locator }) => [quote, locator]),
    [
      ["Проект А", { type: "line", index: 1, start: 2, end: 10 }],
      ["Дата неизвестна", { type: "line", index: 3, start: 0, end: 15 }],
    ]
  );
});

test("DOCX distinguishes ordinary paragraphs and table cells", async () => {
  const result = await extractImportDocument(
    "test.docx",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    word(
      "<w:p><w:r><w:t>Паспорт</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Срок &amp; этап</w:t></w:r></w:p></w:tc></w:tr></w:tbl>"
    )
  );
  assert.deepEqual(
    result.excerpts.map(({ quote, locator }) => [quote, locator]),
    [
      ["Паспорт", { type: "paragraph", index: 1, start: 0, end: 7 }],
      [
        "Срок & этап",
        { type: "cell", index: 1, row: 1, column: 1, start: 0, end: 11 },
      ],
    ]
  );
});

test("PDF with text returns exact page quotes; image-only PDF explains the next step", async () => {
  const result = await extractImportDocument(
    "test.pdf",
    "application/pdf",
    pdf("BT /F1 12 Tf 10 30 Td (Project A) Tj ET")
  );
  assert.equal(result.excerpts[0].quote, "Project A");
  assert.deepEqual(result.excerpts[0].locator, {
    type: "page",
    index: 1,
    start: 0,
    end: 9,
  });
  await assert.rejects(
    extractImportDocument("test.pdf", "application/pdf", pdf("q Q")),
    { code: "scan_required" }
  );
});

test("bounds bytes, pages, extracted text and rejects corrupt formats", async () => {
  await assert.rejects(
    extractImportDocument(
      "large.txt",
      "text/plain",
      Buffer.alloc(importFileBytes + 1)
    ),
    { status: 413 }
  );
  await assert.rejects(
    extractImportDocument("large.txt", "text/plain", text("a".repeat(60_001))),
    { status: 413 }
  );
  await assert.rejects(
    extractImportDocument("test.pdf", "application/pdf", pdf("q Q", 31)),
    { status: 413 }
  );
  await assert.rejects(
    extractImportDocument(
      "test.pdf",
      "application/pdf",
      text("%PDF-1.4\ninvalid")
    ),
    { code: "invalid_document" }
  );
  await assert.rejects(
    extractImportDocument(
      "test.docx",
      "application/octet-stream",
      word("<w:p><w:r>broken")
    ),
    { code: "invalid_document" }
  );
  await assert.rejects(
    extractImportDocument("test.txt", "text/plain", pdf("q Q")),
    { code: "invalid_document" }
  );
});
