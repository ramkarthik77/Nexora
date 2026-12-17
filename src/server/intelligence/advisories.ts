// Offline advisory dataset for deterministic dependency scanning (no network access). Each entry uses real,
// public CVE identifiers for well-known vulnerable versions. Ranges: introduced (inclusive) .. fixed (exclusive).
export interface Advisory {
  ecosystem: "maven" | "npm";
  /** Maven "group:artifact" or npm package name. */
  package: string;
  cve: string;
  title: string;
  severity: "critical" | "high" | "medium" | "low";
  cvss: number;
  ranges: { introduced: string; fixed: string }[];
}

export const ADVISORIES: Advisory[] = [
  { ecosystem: "maven", package: "org.apache.logging.log4j:log4j-core", cve: "CVE-2021-44228", title: "Log4Shell: JNDI lookup remote code execution in Apache Log4j 2", severity: "critical", cvss: 10.0, ranges: [{ introduced: "2.0.0", fixed: "2.15.0" }] },
  { ecosystem: "maven", package: "org.apache.logging.log4j:log4j-core", cve: "CVE-2021-45046", title: "Apache Log4j 2 Thread Context lookup RCE (incomplete Log4Shell fix)", severity: "critical", cvss: 9.0, ranges: [{ introduced: "2.0.0", fixed: "2.16.0" }] },
  { ecosystem: "maven", package: "org.apache.logging.log4j:log4j-core", cve: "CVE-2021-44832", title: "Apache Log4j 2 JDBC Appender remote code execution", severity: "medium", cvss: 6.6, ranges: [{ introduced: "2.0.0", fixed: "2.17.1" }] },
  { ecosystem: "maven", package: "org.apache.commons:commons-text", cve: "CVE-2022-42889", title: "Text4Shell: variable interpolation remote code execution in Apache Commons Text", severity: "critical", cvss: 9.8, ranges: [{ introduced: "1.5", fixed: "1.10.0" }] },
  { ecosystem: "maven", package: "com.fasterxml.jackson.core:jackson-databind", cve: "CVE-2020-36518", title: "jackson-databind deeply nested JSON denial of service", severity: "high", cvss: 7.5, ranges: [{ introduced: "2.0.0", fixed: "2.12.6.1" }, { introduced: "2.13.0", fixed: "2.13.2.1" }] },
  { ecosystem: "maven", package: "com.fasterxml.jackson.core:jackson-databind", cve: "CVE-2019-12384", title: "jackson-databind polymorphic typing deserialization gadget", severity: "medium", cvss: 5.9, ranges: [{ introduced: "2.9.0", fixed: "2.9.9.1" }] },
  { ecosystem: "maven", package: "commons-collections:commons-collections", cve: "CVE-2015-7501", title: "Apache Commons Collections InvokerTransformer deserialization RCE", severity: "critical", cvss: 9.8, ranges: [{ introduced: "3.0", fixed: "3.2.2" }] },
  { ecosystem: "maven", package: "org.apache.commons:commons-collections4", cve: "CVE-2015-7501", title: "Apache Commons Collections deserialization RCE", severity: "critical", cvss: 9.8, ranges: [{ introduced: "4.0", fixed: "4.1" }] },
  { ecosystem: "maven", package: "org.yaml:snakeyaml", cve: "CVE-2022-1471", title: "SnakeYAML Constructor deserialization remote code execution", severity: "high", cvss: 8.3, ranges: [{ introduced: "0", fixed: "2.0" }] },
  { ecosystem: "maven", package: "org.springframework:spring-beans", cve: "CVE-2022-22965", title: "Spring4Shell: data binding remote code execution in Spring Framework", severity: "critical", cvss: 9.8, ranges: [{ introduced: "5.3.0", fixed: "5.3.18" }, { introduced: "5.2.0", fixed: "5.2.20" }] },
  { ecosystem: "maven", package: "org.springframework:spring-webmvc", cve: "CVE-2022-22965", title: "Spring4Shell: data binding remote code execution in Spring Framework", severity: "critical", cvss: 9.8, ranges: [{ introduced: "5.3.0", fixed: "5.3.18" }, { introduced: "5.2.0", fixed: "5.2.20" }] },
  { ecosystem: "maven", package: "org.springframework:spring-core", cve: "CVE-2022-22965", title: "Spring4Shell: data binding remote code execution in Spring Framework", severity: "critical", cvss: 9.8, ranges: [{ introduced: "5.3.0", fixed: "5.3.18" }, { introduced: "5.2.0", fixed: "5.2.20" }] },
  { ecosystem: "maven", package: "com.thoughtworks.xstream:xstream", cve: "CVE-2021-39144", title: "XStream arbitrary code execution via crafted XML", severity: "high", cvss: 8.5, ranges: [{ introduced: "0", fixed: "1.4.18" }] },
  { ecosystem: "maven", package: "org.apache.httpcomponents:httpclient", cve: "CVE-2020-13956", title: "Apache HttpClient incorrect handling of malformed authority in request URIs", severity: "medium", cvss: 5.3, ranges: [{ introduced: "0", fixed: "4.5.13" }] },
  { ecosystem: "maven", package: "org.apache.struts:struts2-core", cve: "CVE-2017-5638", title: "Apache Struts Jakarta multipart parser remote code execution", severity: "critical", cvss: 10.0, ranges: [{ introduced: "2.3.5", fixed: "2.3.32" }, { introduced: "2.5.0", fixed: "2.5.10.1" }] },
  { ecosystem: "maven", package: "com.google.guava:guava", cve: "CVE-2023-2976", title: "Guava FileBackedOutputStream insecure temporary directory", severity: "medium", cvss: 7.1, ranges: [{ introduced: "1.0", fixed: "32.0.0" }] },
  { ecosystem: "maven", package: "org.jsoup:jsoup", cve: "CVE-2022-36033", title: "jsoup cleaner may incorrectly sanitize crafted XSS attempts", severity: "medium", cvss: 6.1, ranges: [{ introduced: "0", fixed: "1.15.3" }] },
  { ecosystem: "maven", package: "commons-io:commons-io", cve: "CVE-2021-29425", title: "Apache Commons IO path traversal in FileNameUtils.normalize", severity: "medium", cvss: 4.8, ranges: [{ introduced: "0", fixed: "2.7" }] },
  { ecosystem: "maven", package: "com.google.code.gson:gson", cve: "CVE-2022-25647", title: "Gson deserialization of untrusted data denial of service", severity: "high", cvss: 7.7, ranges: [{ introduced: "0", fixed: "2.8.9" }] },
  { ecosystem: "maven", package: "org.apache.santuario:xmlsec", cve: "CVE-2022-47966", title: "Apache Santuario XML Security remote code execution", severity: "critical", cvss: 9.8, ranges: [{ introduced: "0", fixed: "1.4.2" }] },
  { ecosystem: "npm", package: "lodash", cve: "CVE-2020-8203", title: "lodash prototype pollution in zipObjectDeep", severity: "high", cvss: 7.4, ranges: [{ introduced: "0", fixed: "4.17.19" }] },
  { ecosystem: "npm", package: "lodash", cve: "CVE-2021-23337", title: "lodash command injection via template", severity: "high", cvss: 7.2, ranges: [{ introduced: "0", fixed: "4.17.21" }] },
  { ecosystem: "npm", package: "minimist", cve: "CVE-2020-7598", title: "minimist prototype pollution", severity: "medium", cvss: 5.6, ranges: [{ introduced: "0", fixed: "1.2.3" }] },
  { ecosystem: "npm", package: "minimist", cve: "CVE-2021-44906", title: "minimist prototype pollution via constructor", severity: "critical", cvss: 9.8, ranges: [{ introduced: "0", fixed: "1.2.6" }] },
  { ecosystem: "npm", package: "axios", cve: "CVE-2020-28168", title: "axios server-side request forgery via redirect", severity: "medium", cvss: 5.9, ranges: [{ introduced: "0", fixed: "0.21.1" }] },
  { ecosystem: "npm", package: "axios", cve: "CVE-2023-45857", title: "axios exposes XSRF-TOKEN to third-party hosts", severity: "medium", cvss: 6.5, ranges: [{ introduced: "0.8.1", fixed: "1.6.0" }] },
  { ecosystem: "npm", package: "node-forge", cve: "CVE-2022-24771", title: "node-forge RSA PKCS#1 v1.5 signature verification bypass", severity: "high", cvss: 7.5, ranges: [{ introduced: "0", fixed: "1.3.0" }] },
  { ecosystem: "npm", package: "jquery", cve: "CVE-2020-11022", title: "jQuery cross-site scripting in htmlPrefilter", severity: "medium", cvss: 6.1, ranges: [{ introduced: "1.2.0", fixed: "3.5.0" }] },
  { ecosystem: "npm", package: "handlebars", cve: "CVE-2021-23369", title: "handlebars remote code execution when compiling untrusted templates", severity: "critical", cvss: 9.8, ranges: [{ introduced: "0", fixed: "4.7.7" }] },
  { ecosystem: "npm", package: "moment", cve: "CVE-2022-24785", title: "moment path traversal in locale loading", severity: "high", cvss: 7.5, ranges: [{ introduced: "1.0.1", fixed: "2.29.2" }] },
  { ecosystem: "npm", package: "jsonwebtoken", cve: "CVE-2022-23529", title: "jsonwebtoken insecure key handling", severity: "high", cvss: 7.6, ranges: [{ introduced: "0", fixed: "9.0.0" }] },
  { ecosystem: "npm", package: "ua-parser-js", cve: "CVE-2021-27292", title: "ua-parser-js regular expression denial of service", severity: "high", cvss: 7.5, ranges: [{ introduced: "0.7.14", fixed: "0.7.24" }] },
];

/** Libraries that are end-of-life / unsupported (engineering health). */
export const UNSUPPORTED: { ecosystem: "maven" | "npm"; package: string; below: string; reason: string }[] = [
  { ecosystem: "maven", package: "log4j:log4j", below: "99", reason: "Log4j 1.x reached end of life in 2015" },
  { ecosystem: "maven", package: "commons-collections:commons-collections", below: "99", reason: "Commons Collections 3.x is superseded by commons-collections4" },
  { ecosystem: "npm", package: "angular", below: "99", reason: "AngularJS 1.x reached end of life in January 2022" },
  { ecosystem: "npm", package: "jquery", below: "3.0.0", reason: "jQuery 1.x/2.x are no longer maintained" },
  { ecosystem: "maven", package: "javax.servlet:javax.servlet-api", below: "4.0.0", reason: "Servlet 3.x API is outdated" },
  { ecosystem: "maven", package: "org.slf4j:slf4j-api", below: "1.7.99", reason: "SLF4J 1.7.x line is in maintenance only" },
];

/** Numeric-aware version comparison ("2.12.6.1" vs "2.12.10", "32.1.2-jre"). */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/i, "").split(/[.\-+_]/), pb = b.replace(/^v/i, "").split(/[.\-+_]/);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const x = pa[i] ?? "0", y = pb[i] ?? "0";
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny) { const d = Number(x) - Number(y); if (d) return d < 0 ? -1 : 1; continue; }
    if (nx !== ny) return nx ? 1 : -1; // "1.0" > "1.0-beta"
    const c = x.localeCompare(y);
    if (c) return c;
  }
  return 0;
}

export function vulnerabilitiesFor(ecosystem: string, pkg: string, version: string): Advisory[] {
  const p = pkg.toLowerCase();
  return ADVISORIES.filter((a) => a.ecosystem === ecosystem && a.package === p && a.ranges.some((r) => compareVersions(version, r.introduced) >= 0 && compareVersions(version, r.fixed) < 0));
}

export function fixedVersion(a: Advisory, version: string): string {
  return a.ranges.find((r) => compareVersions(version, r.introduced) >= 0 && compareVersions(version, r.fixed) < 0)?.fixed ?? a.ranges[0].fixed;
}
