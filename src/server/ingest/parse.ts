// Format detection (extension + magic bytes) and parser dispatch. parseFile never throws: corrupt input
// yields "unreadable", password-protected files "encrypted", images/binaries "unsupported", no text "empty".
import JSZip from "jszip";
import type { ParseResult, Parser } from "./types";
import { LIMITS, baseName, errorMessage, extOf } from "./parsers/util";
import { parseXlsx } from "./parsers/xlsx";
import { parseCsv } from "./parsers/csv";
import { parseDocx } from "./parsers/docx";
import { parsePdf } from "./parsers/pdf";
import { parsePptx } from "./parsers/pptx";
import { parseJson } from "./parsers/json";
import { parseXml } from "./parsers/xml";
import { parseMarkdown, parseText } from "./parsers/text";
import { parseHtml } from "./parsers/html";

export type ParseableFormat = "xlsx" | "csv" | "docx" | "pdf" | "pptx" | "json" | "xml" | "md" | "txt" | "html";
export type DetectedFormat =
  | ParseableFormat
  | "image"          // raster/vector images — require an approved AI provider
  | "ole-encrypted"  // password-protected Office document (CFB container with EncryptedPackage)
  | "ole"            // legacy binary Office format (.doc/.xls/.ppt)
  | "archive"        // zip / other archives that are not Office packages
  | "binary"         // unknown binary content
  | "unknown";       // empty or unrecognised

export const IMAGE_MESSAGE = "Image understanding requires an approved AI provider; not processed in local mode";

const EXT_MAP: Record<string, ParseableFormat> = {
  xlsx: "xlsx", xlsm: "xlsx",
  csv: "csv", tsv: "csv",
  docx: "docx", docm: "docx",
  pdf: "pdf",
  pptx: "pptx", pptm: "pptx",
  json: "json", ndjson: "json", jsonl: "json", har: "json",
  xml: "xml", pom: "xml", xsd: "xml", plist: "xml",
  md: "md", markdown: "md",
  txt: "txt", text: "txt", log: "txt", any: "txt", conf: "txt", cfg: "txt", ini: "txt", vhost: "txt", properties: "txt", yaml: "txt", yml: "txt", rules: "txt", farm: "txt",
  html: "html", htm: "html", xhtml: "html",
};
const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "bmp", "tif", "tiff", "webp", "svg", "heic", "ico", "vsdx", "drawio"]);
const LEGACY_OFFICE_EXT = new Set(["doc", "xls", "ppt", "msg", "vsd"]);

const startsWith = (buf: Buffer, bytes: number[]) => bytes.every((b, i) => buf[i] === b);

function isImageMagic(buf: Buffer): boolean {
  return (
    startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) || // PNG
    startsWith(buf, [0xff, 0xd8, 0xff]) || // JPEG
    startsWith(buf, [0x47, 0x49, 0x46, 0x38]) || // GIF
    startsWith(buf, [0x42, 0x4d]) && buf.length > 26 && buf.readUInt32LE(2) === buf.length || // BMP
    startsWith(buf, [0x49, 0x49, 0x2a, 0x00]) || startsWith(buf, [0x4d, 0x4d, 0x00, 0x2a]) || // TIFF
    (startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && buf.subarray(8, 12).toString("latin1") === "WEBP")
  );
}

/**
 * Heuristic: content is binary if it has NUL bytes or many non-text bytes in the first 8 KB. With `tolerant`
 * (a known text extension) a few stray NULs (≤1%) are accepted and later stripped.
 */
export function looksBinary(buf: Buffer, tolerant = false): boolean {
  if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) return false; // UTF-16 BOM
  const sample = buf.subarray(0, 8192);
  if (sample.length === 0) return false;
  let odd = 0;
  let nul = 0;
  for (const byte of sample) {
    if (byte === 0) nul++;
    else if (byte < 7 || (byte > 13 && byte < 32 && byte !== 27)) odd++;
  }
  if (nul > 0 && (!tolerant || nul > Math.max(4, sample.length * 0.01))) return true;
  if (odd / sample.length > 0.05) return true;
  // Invalid UTF-8 heavy content is treated as binary.
  const decoded = new TextDecoder("utf-8").decode(sample);
  const replacements = (decoded.match(/\uFFFD/g) ?? []).length;
  return replacements / Math.max(decoded.length, 1) > 0.1;
}

function sniffText(buf: Buffer): ParseableFormat {
  const head = buf.subarray(0, 4096).toString("utf8").replace(/^\uFEFF/, "").trimStart();
  if (/^[{[]/.test(head)) return "json";
  if (/^<!doctype html|^<html[\s>]/i.test(head)) return "html";
  if (/^<\?xml|^<[A-Za-z_][\w:.-]*[\s>]/.test(head)) return /<html[\s>]/i.test(head) ? "html" : "xml";
  if (/^#{1,6}\s|\n#{1,6}\s|\n\|.*\|\s*\n\|\s*:?-{3}/.test(head)) return "md";
  return "txt";
}

/** Detect the effective format from the file name and leading bytes. */
export function detectFormat(fileName: string, buf: Buffer): DetectedFormat {
  const ext = extOf(fileName);
  if (!buf || buf.length === 0) return EXT_MAP[ext] ?? "unknown";
  if (startsWith(buf, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    const hay = buf.subarray(0, Math.min(buf.length, 4 * 1024 * 1024));
    if (hay.includes(Buffer.from("EncryptedPackage", "utf16le")) || hay.includes(Buffer.from("EncryptionInfo", "utf16le"))) return "ole-encrypted";
    return "ole";
  }
  if (buf.subarray(0, 1024).includes(Buffer.from("%PDF-"))) return "pdf";
  if (isImageMagic(buf) || IMAGE_EXT.has(ext)) return "image";
  if (startsWith(buf, [0x50, 0x4b, 0x03, 0x04]) || startsWith(buf, [0x50, 0x4b, 0x05, 0x06])) {
    const head = buf.subarray(0, Math.min(buf.length, 64 * 1024)).toString("latin1");
    if (ext === "xlsx" || ext === "xlsm" || head.includes("xl/")) return "xlsx";
    if (ext === "docx" || ext === "docm" || head.includes("word/")) return "docx";
    if (ext === "pptx" || ext === "pptm" || head.includes("ppt/")) return "pptx";
    return "archive";
  }
  if (LEGACY_OFFICE_EXT.has(ext)) return "ole";
  const byExt = EXT_MAP[ext];
  if (looksBinary(buf, !!byExt)) return "binary";
  if (byExt && !["xlsx", "docx", "pptx", "pdf"].includes(byExt)) return byExt;
  return sniffText(buf);
}

const PARSERS: Record<ParseableFormat, Parser> = {
  xlsx: parseXlsx, csv: parseCsv, docx: parseDocx, pdf: parsePdf, pptx: parsePptx,
  json: parseJson, xml: parseXml, md: parseMarkdown, txt: parseText, html: parseHtml,
};

async function zipMembersLookEncrypted(buf: Buffer): Promise<boolean> {
  try {
    await JSZip.loadAsync(buf);
    return false;
  } catch (err) {
    return /encrypt/i.test(errorMessage(err));
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    p.finally(() => timer && clearTimeout(timer)),
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`parsing exceeded ${Math.round(ms / 1000)}s`)), ms);
    }),
  ]);
}

/** Parse a file buffer into segments/tables with source locators. Never throws. */
export async function parseFile(buf: Buffer, fileName: string): Promise<ParseResult> {
  const name = baseName(fileName);
  try {
    if (!buf || buf.length === 0) return { status: "empty", message: `${name} is empty (0 bytes).` };
    if (buf.length > LIMITS.maxInputBytes) {
      return { status: "unreadable", message: `${name} is ${(buf.length / 1048576).toFixed(0)} MB, above the ${LIMITS.maxInputBytes / 1048576} MB limit. Split or export a smaller extract.` };
    }
    const format = detectFormat(fileName, buf);
    switch (format) {
      case "image":
        return { status: "unsupported", message: IMAGE_MESSAGE };
      case "ole-encrypted":
        return { status: "encrypted", message: `${name} is password-protected. Remove the password (or export an unprotected copy) and re-run discovery.` };
      case "ole":
        return { status: "unsupported", message: `${name} uses a legacy binary Office format. Save it as .docx/.xlsx/.pptx and re-run discovery.` };
      case "archive":
        if (await zipMembersLookEncrypted(buf)) return { status: "encrypted", message: `${name} is an encrypted archive. Provide the extracted documents instead.` };
        return { status: "unsupported", message: `${name} is an archive. Extract its documents into the authorized folder so they can be discovered individually.` };
      case "binary":
      case "unknown":
        return { status: "unsupported", message: `${name} is not a supported document format (supported: XLSX, CSV, DOCX, PDF, PPTX, JSON, XML, Markdown, text, HTML).` };
    }
    if (format === "pdf") {
      const tail = buf.subarray(Math.max(0, buf.length - 64 * 1024)).toString("latin1");
      const head = buf.subarray(0, Math.min(buf.length, 2 * 1024 * 1024)).toString("latin1");
      if (/\/Encrypt\s/.test(tail) || /\/Encrypt\s+\d+\s+\d+\s+R/.test(head)) {
        return { status: "encrypted", message: `${name} is an encrypted PDF. Provide an unprotected copy and re-run discovery.` };
      }
    }
    const parser = PARSERS[format];
    const result = await withTimeout(parser(buf, fileName), LIMITS.timeoutMs);
    if (result.status === "parsed" && result.doc.segments.length === 0 && !result.doc.text.trim()) {
      return { status: "empty", message: `${name} contains no extractable text.` };
    }
    return result;
  } catch (err) {
    const msg = errorMessage(err);
    if (/password|encrypt/i.test(msg)) {
      return { status: "encrypted", message: `${name} is password-protected or encrypted. Provide an unprotected copy and re-run discovery.` };
    }
    return {
      status: "unreadable",
      message: `${name} could not be read (${msg}). The file may be corrupted or truncated — re-export it from the source system and re-run discovery.`,
    };
  }
}
