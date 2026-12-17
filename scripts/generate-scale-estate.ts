// Generates a large synthetic estate for performance acceptance (spec §26): N websites across
// N/12 applications, shared dispatchers/CDN, certificates and DNS. Deterministic (seeded PRNG).
//   npx tsx scripts/generate-scale-estate.ts --websites 5000 --out var/scale/estate-5000
import fs from "node:fs";
import path from "node:path";

const args = Object.fromEntries(process.argv.slice(2).reduce<string[][]>((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
const N = Number(args.websites ?? 1000);
const out = path.resolve(String(args.out ?? `var/scale/estate-${N}`));
let seed = 42;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
const csv = (rows: (string | number)[][]) => rows.map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c)).join(",")).join("\n") + "\n";

const regions = ["NA", "EMEA", "APAC", "LATAM"];
const platforms = ["AEM as a Cloud Service", "AEM 6.5", "Edge Delivery Services"];
const appCount = Math.max(3, Math.ceil(N / 12));
const dispCount = Math.max(2, Math.ceil(appCount / 8));
const apps = Array.from({ length: appCount }, (_, i) => ({
  name: `Scale Application ${String(i + 1).padStart(4, "0")}`, baid: `BAID-${70000 + i}`,
  owner: `Owner ${String.fromCharCode(65 + (i % 26))}${i}`, platform: pick(platforms), dispatcher: `disp-scale-${String((i % dispCount) + 1).padStart(2, "0")}`,
}));
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "inventory"), { recursive: true });
fs.writeFileSync(path.join(out, "inventory/application-inventory.csv"), csv([["Application Name", "BAID", "Business Owner", "Platform", "Criticality", "Dispatcher Farm"], ...apps.map((a) => [a.name, a.baid, a.owner, a.platform, pick(["High", "Medium", "Low"]), a.dispatcher])]));
const sites = Array.from({ length: N }, (_, i) => {
  const app = apps[i % appCount];
  return { domain: `www.scale-${i + 1}.example.com`, app: app.name, region: pick(regions), env: i % 10 === 0 ? "Stage" : "Production", dispatcher: app.dispatcher, brand: `Brand ${(i % 40) + 1}` };
});
fs.writeFileSync(path.join(out, "inventory/website-inventory.csv"), csv([["Domain", "Brand", "Region", "Application", "Environment", "Dispatcher Farm"], ...sites.map((s) => [s.domain, s.brand, s.region, s.app, s.env, s.dispatcher])]));
const ref = Date.UTC(2026, 11, 1);
fs.writeFileSync(path.join(out, "inventory/certificate-inventory.csv"), csv([["Common Name", "Issuer", "Not After", "Owner", "Environment"], ...sites.map((s, i) => [s.domain, "Example Trust CA", new Date(ref + (Math.floor(rnd() * 500) - 40) * 86400000).toISOString().slice(0, 10), apps[i % appCount].owner, s.env])]));
fs.writeFileSync(path.join(out, "inventory/dns-export.csv"), csv([["Zone", "Record", "Type", "Value", "TTL"], ...sites.map((s) => ["example.com", s.domain, "CNAME", `cdn.example.net`, 300])]));
console.log(`Wrote ${N} websites, ${appCount} applications, ${dispCount} dispatchers to ${out}`);
