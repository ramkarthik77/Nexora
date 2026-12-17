// DOCX parser: mammoth converts to semantic HTML (headings, paragraphs, tables), then the HTML walker
// produces segments with {heading, paragraph} and table rows with {heading, table, row}.
import mammoth from "mammoth";
import type { Parser } from "../types";
import { DocBuilder } from "./util";
import { walkHtml } from "./html";

export const parseDocx: Parser = async (buf) => {
  const b = new DocBuilder("docx");
  const result = await mammoth.convertToHtml(
    { buffer: Buffer.from(buf) },
    {
      // Images are not analysed in local mode; drop them instead of inlining base64.
      convertImage: mammoth.images.imgElement(async () => {
        b.warn("Embedded images were not analysed (image understanding requires an approved AI provider).");
        return { src: "", alt: "" };
      }),
      includeDefaultStyleMap: true,
    },
  );
  const msgs = result.messages.filter((m) => m.type === "error" || !/unrecognised (paragraph|run) style/i.test(m.message));
  for (const m of msgs.slice(0, 5)) b.warn(`DOCX conversion: ${m.message}`);
  walkHtml(result.value, b);
  return b.result({}, "The Word document contains no text.");
};
