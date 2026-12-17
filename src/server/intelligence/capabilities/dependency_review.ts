// Capability 6 — Dependency review: Maven/npm manifests and dependency lists → library components with
// versions, linked to the repository (and application) that depends on them. Vulnerability matching against the
// offline advisory dataset happens in the Assess stage (scanner findings).
import type { Capability, ExtractInput } from "../types";
import type { Locator } from "../../ingest/types";
import { clean, isBlankish } from "../normalize";
import { CONF, ClaimSink, hasRole, roleRows } from "./helpers";

export function libraryKey(ecosystem: string, pkg: string, version: string): string {
  return `${ecosystem}:${pkg.toLowerCase()}@${version.toLowerCase()}`;
}

/** Split "spring-beans 5.3.17", "lodash@4.17.15", "org.x:y:1.2" into name + version. */
export function splitPackage(raw: string): { name: string; version: string | null } {
  const v = clean(raw);
  let m = v.match(/^(@?[\w.\-/:]+?)[@\s:]v?(\d+(?:\.[\w-]+)+)$/);
  if (m) return { name: m[1], version: m[2] };
  m = v.match(/^(.+?)\s+v?(\d+(?:\.\d+)+[\w.-]*)$/);
  if (m) return { name: m[1], version: m[2] };
  return { name: v, version: null };
}

function records(doc: ExtractInput): { path: string; key: string; value: string; locator: Locator }[] {
  return doc.parsed.segments.filter((s) => s.kind === "record" && s.data).map((s) => {
    const [key, value] = Object.entries(s.data!)[0] ?? ["", ""];
    return { path: (s.locator as any).path as string, key, value, locator: s.locator };
  });
}

/** The repository a manifest belongs to: scm/repository URL, "repository org/name" in a description, or the artifact name. */
export function manifestRepository(doc: ExtractInput): { repo: string | null; locator: Locator | null } {
  const recs = records(doc);
  const url = recs.find((r) => /(repository\.url|scm\.(url|connection|developerConnection))$/i.test(r.path));
  if (url) { const m = url.value.match(/[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/); if (m) return { repo: m[1], locator: url.locator }; }
  for (const r of recs) { const m = r.value.match(/\brepo(?:sitory)?\s+([\w.-]+\/[\w.-]+)/i); if (m) return { repo: m[1], locator: r.locator }; }
  const art = recs.find((r) => /^\$\.project\.artifactId$/.test(r.path)) ?? recs.find((r) => /^\$\.name$/.test(r.path));
  if (art) return { repo: art.value.replace(/^@[\w-]+\//, ""), locator: art.locator };
  return { repo: null, locator: null };
}

function isNpmManifest(doc: ExtractInput) {
  return records(doc).some((r) => /^\$\.(dependencies|devDependencies|peerDependencies|optionalDependencies)[.[]/.test(r.path));
}

export const dependencyReview: Capability = {
  id: "dependency_review",
  applies: (doc) => hasRole(doc, "dependency") || isNpmManifest(doc),
  extract(doc) {
    const sink = new ClaimSink("dependency_review");
    const { repo, locator: repoLoc } = manifestRepository(doc);
    const props = new Map(records(doc).filter((r) => /\.properties/.test(r.path)).map((r) => [r.key.replace(/^properties\./, ""), r.value]));
    const add = (ecosystem: "maven" | "npm", pkg: string, version: string, scope: string, locator: Locator, conf: number) => {
      let ver = version.trim();
      const prop = ver.match(/^\$\{(.+)\}$/);
      if (prop) ver = props.get(prop[1]) ?? ver;
      ver = ver.replace(/^[\^~>=<\s]+/, "");
      if (!ver || isBlankish(ver) || /^\$\{/.test(ver)) return;
      const key = libraryKey(ecosystem, pkg, ver);
      sink.claims.push({ capability: "dependency_review", subjectType: "library", subjectKey: key, subjectName: `${pkg} ${ver}`, predicate: "exists", value: null, locator, confidence: conf });
      for (const [p, v] of Object.entries({ ecosystem, package: pkg.toLowerCase(), version: ver, scope: scope || (ecosystem === "maven" ? "compile" : "runtime") })) {
        sink.claims.push({ capability: "dependency_review", subjectType: "library", subjectKey: key, subjectName: `${pkg} ${ver}`, predicate: p, value: v, locator, confidence: conf });
      }
      if (repo) sink.claims.push({ capability: "dependency_review", subjectType: "repository", subjectKey: repo.toLowerCase(), subjectName: repo, predicate: "rel:depends_on", objectType: "library", objectKey: key, objectName: `${pkg} ${ver}`, value: { scope }, locator, confidence: conf });
    };
    for (const t of roleRows(doc, ["dependency"], ["group", "library", "version", "scope", "ecosystem"])) {
      for (const r of t.rows) {
        const lib = r.get("library") || r.values["artifactId"] || r.values["artifact id"] || "";
        if (!lib) continue;
        let group = r.get("group");
        let name = lib;
        if (!group && lib.includes(":")) { const parts = lib.split(":"); group = parts[0]; name = parts[1]; }
        const eco = /npm|node|javascript/i.test(r.get("ecosystem")) ? "npm" : group || /maven|java/i.test(r.get("ecosystem")) ? "maven" : "npm";
        const pkg = eco === "maven" ? `${group}:${name}` : name;
        let version = r.get("version");
        if (!version) { const sp = splitPackage(lib); if (sp.version) version = sp.version; }
        add(eco, pkg, version, r.get("scope"), r.locator, CONF.record);
      }
    }
    for (const r of records(doc)) {
      const m = r.path.match(/^\$\.(dependencies|devDependencies|peerDependencies|optionalDependencies)(?:\.([\w.-]+)|\["([^"]+)"\])$/);
      if (!m) continue;
      const name = m[2] ?? m[3];
      add("npm", name, r.value, m[1] === "devDependencies" ? "dev" : m[1] === "peerDependencies" ? "peer" : "runtime", r.locator, CONF.record);
    }
    if (repo && repoLoc) sink.entity("repository", repo, repoLoc, CONF.record - 0.1, { manifest: doc.relPath });
    return sink.claims;
  },
};
