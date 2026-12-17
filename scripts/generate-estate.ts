// Generate a deterministic synthetic estate.
//   npx tsx scripts/generate-estate.ts [--out estate] [--variant primary|unseen]
import { createHash } from "node:crypto";
import { generateEstate, type EstateVariant } from "../src/server/estate-gen";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0) return process.argv[i + 1];
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq?.slice(name.length + 3);
}

async function main() {
  const variant = (arg("variant") ?? "primary") as EstateVariant;
  if (variant !== "primary" && variant !== "unseen") throw new Error(`--variant must be primary or unseen (got ${variant})`);
  const out = arg("out") ?? (variant === "unseen" ? "estate-unseen" : "estate");
  const files = await generateEstate(out, variant);
  const digest = createHash("sha256");
  for (const f of files) digest.update(f.path).update(f.content);
  for (const f of files) console.log(`  ${f.path}  (${f.content.length.toLocaleString("en-US")} bytes)`);
  console.log(`\nWrote ${files.length} files (${variant}) to ${out}/  sha256=${digest.digest("hex").slice(0, 16)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
