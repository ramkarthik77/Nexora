// Self-contained interactive HTML report: no external assets, sortable/filterable tables, light/dark, printable.
import type { ReportModel, ReportTable, CellValue } from "./model";

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const fmt = (v: CellValue, type?: string) => (v == null || v === "" ? "—" : type === "percent" ? `${v}%` : typeof v === "number" ? v.toLocaleString("en-GB") : String(v));
const SEV = new Set(["critical", "high", "medium", "low", "info"]);

function cell(v: CellValue, type?: string) {
  if ((type === "severity" || type === "status") && v) {
    const cls = SEV.has(String(v)) ? String(v) : /^(confirmed|pass|compliant|completed|done|validated|closed|resolved)$/.test(String(v)) ? "ok" : /^(fail|violation|expired|missing|failed)$/.test(String(v)) ? "critical" : /^(partial|open|discovered|manual_review|monitoring_only)$/.test(String(v)) ? "medium" : "neutral";
    return `<span class="pill ${cls}">${esc(String(v).replace(/_/g, " "))}</span>`;
  }
  return esc(fmt(v, type));
}

function renderTable(t: ReportTable) {
  const num = (type?: string) => type === "number" || type === "percent";
  return `<div class="table-block" data-table>
  <div class="table-head"><h3>${esc(t.title)}</h3><span class="count">${t.rows.length.toLocaleString("en-GB")} row${t.rows.length === 1 ? "" : "s"}${t.truncatedFrom ? ` (of ${t.truncatedFrom.toLocaleString("en-GB")})` : ""}</span>
  ${t.rows.length > 8 ? `<input type="search" aria-label="Filter ${esc(t.title)}" placeholder="Filter rows…" data-filter>` : ""}</div>
  ${t.note ? `<p class="note">${esc(t.note)}</p>` : ""}
  ${t.rows.length ? `<div class="scroll"><table><thead><tr>${t.columns.map((c, i) => `<th scope="col" class="${num(c.type) ? "num" : ""}"><button type="button" data-sort="${i}" data-type="${num(c.type) ? "n" : "s"}">${esc(c.label)}</button></th>`).join("")}</tr></thead>
  <tbody>${t.rows.map((r) => `<tr>${t.columns.map((c) => `<td class="${num(c.type) ? "num" : ""}" data-v="${esc(r[c.key] ?? "")}">${cell(r[c.key] ?? null, c.type)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : `<p class="empty">No records.</p>`}
</div>`;
}

export function renderHtml(m: ReportModel): string {
  const generated = new Date(m.generatedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC";
  const toc = m.sections.map((s) => `<a href="#${esc(s.id)}">${esc(s.title)}</a>`).join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(m.title)} — ${esc(m.workspace)}</title>
<style>
:root{--bg:#fcfcfd;--panel:#fff;--fg:#141a26;--muted:#5d6472;--subtle:#7d8390;--border:#e3e6ea;--accent:#4f46e5;--critical:#dc2645;--high:#ef5a17;--medium:#b77a09;--low:#1683b3;--ok:#178a59;--neutral:#7d8390}
@media (prefers-color-scheme:dark){:root{--bg:#0d0f14;--panel:#13161d;--fg:#eceff4;--muted:#a3a8b2;--subtle:#7e838d;--border:#262a33;--accent:#8b85fa;--critical:#f05370;--high:#f5823d;--medium:#f2b52e;--low:#4ab8ee;--ok:#3fbf86;--neutral:#8d929c}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
.wrap{max-width:1180px;margin:0 auto;padding:32px 24px 64px}
header{border-bottom:1px solid var(--border);padding-bottom:20px;margin-bottom:24px}
.eyebrow{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--subtle);font-weight:600}
h1{font-size:26px;letter-spacing:-.02em;margin:4px 0}h2{font-size:17px;margin:0 0 4px;letter-spacing:-.01em}h3{font-size:13px;margin:0}
.meta{color:var(--muted);font-size:12.5px}.toc{display:flex;flex-wrap:wrap;gap:6px;margin-top:14px}.toc a{font-size:12px;color:var(--muted);text-decoration:none;border:1px solid var(--border);border-radius:999px;padding:3px 10px}.toc a:hover{color:var(--accent);border-color:var(--accent)}
.metrics{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px;margin:0 0 28px}
.metric{background:var(--panel);border:1px solid var(--border);border-radius:12px;padding:14px}.metric .l{font-size:12px;color:var(--muted)}.metric .v{font-size:24px;font-weight:650;letter-spacing:-.02em;font-variant-numeric:tabular-nums;margin-top:4px}.metric .h{font-size:11.5px;color:var(--subtle);margin-top:2px}
.metric.critical .v{color:var(--critical)}.metric.high .v{color:var(--high)}.metric.medium .v{color:var(--medium)}.metric.ok .v{color:var(--ok)}
section{background:var(--panel);border:1px solid var(--border);border-radius:14px;padding:20px;margin-bottom:18px;break-inside:avoid-page}
section>.desc{color:var(--muted);margin:0 0 14px;font-size:13px}
.bars{margin:8px 0 16px}.bars h3{margin-bottom:8px;color:var(--muted);font-weight:600}.bar{display:grid;grid-template-columns:160px 1fr 56px;align-items:center;gap:10px;font-size:12.5px;margin:4px 0}.bar .track{height:8px;background:color-mix(in srgb,var(--border) 60%,transparent);border-radius:4px;overflow:hidden}.bar .fill{height:100%;border-radius:4px;background:var(--accent)}
.bar .fill.critical{background:var(--critical)}.bar .fill.high{background:var(--high)}.bar .fill.medium{background:var(--medium)}.bar .fill.low{background:var(--low)}.bar .fill.ok{background:var(--ok)}.bar .fill.info,.bar .fill.neutral{background:var(--neutral)}.bar .n{text-align:right;font-variant-numeric:tabular-nums;color:var(--muted)}
.table-block{margin-top:14px}.table-head{display:flex;align-items:center;gap:10px;margin-bottom:8px;flex-wrap:wrap}.count{font-size:12px;color:var(--subtle)}
.table-head input{margin-left:auto;height:30px;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--fg);padding:0 10px;font:inherit;font-size:12.5px;min-width:200px}
.scroll{overflow-x:auto;border:1px solid var(--border);border-radius:10px}
table{width:100%;border-collapse:collapse;font-size:12.5px}th{background:color-mix(in srgb,var(--border) 35%,var(--panel));text-align:left;white-space:nowrap;position:sticky;top:0}
th button{all:unset;cursor:pointer;display:block;padding:8px 10px;font-weight:600;color:var(--muted)}th button:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}th button[aria-sort]::after{content:" ↕";opacity:.5}
td{padding:7px 10px;border-top:1px solid var(--border);vertical-align:top}.num{text-align:right;font-variant-numeric:tabular-nums}tr:hover td{background:color-mix(in srgb,var(--accent) 5%,transparent)}
.pill{display:inline-block;border-radius:6px;padding:1px 6px;font-size:11px;font-weight:600;border:1px solid currentColor;text-transform:capitalize;white-space:nowrap}
.pill.critical{color:var(--critical)}.pill.high{color:var(--high)}.pill.medium{color:var(--medium)}.pill.low{color:var(--low)}.pill.ok{color:var(--ok)}.pill.info,.pill.neutral{color:var(--neutral)}
ul.bul{margin:8px 0 0;padding-left:18px;color:var(--muted)}.empty,.note{color:var(--subtle);font-size:12.5px}
.cites li{margin:6px 0;font-size:12.5px}.cites .f{font-weight:600}.cites q{display:block;color:var(--muted);margin-top:2px;quotes:"“" "”"}
footer{color:var(--subtle);font-size:11.5px;margin-top:28px}
@media print{body{background:#fff;color:#000}.table-head input,.toc{display:none}section{border-color:#ccc;break-inside:auto}th{position:static}.scroll{overflow:visible}}
</style></head>
<body><div class="wrap">
<header><div class="eyebrow">STRATUM · ${esc(m.workspace)}</div><h1>${esc(m.title)}</h1>
<div class="meta">${esc(m.subtitle)} · Generated ${esc(generated)}${m.generatedBy ? ` by ${esc(m.generatedBy)}` : ""} · All figures computed from the STRATUM database at generation time.</div>
${m.notes.map((n) => `<div class="meta">${esc(n)}</div>`).join("")}
${toc ? `<nav class="toc" aria-label="Sections">${toc}</nav>` : ""}</header>
${m.metrics.length ? `<div class="metrics">${m.metrics.map((x) => `<div class="metric ${esc(x.tone ?? "")}"><div class="l">${esc(x.label)}</div><div class="v">${esc(typeof x.value === "number" ? x.value.toLocaleString("en-GB") : x.value)}</div>${x.hint ? `<div class="h">${esc(x.hint)}</div>` : ""}</div>`).join("")}</div>` : ""}
${m.sections.map((s) => {
  const max = Math.max(1, ...(s.bars?.items.map((b) => b.value) ?? [1]));
  return `<section id="${esc(s.id)}"><h2>${esc(s.title)}</h2>${s.description ? `<p class="desc">${esc(s.description)}</p>` : ""}
  ${s.bars ? `<div class="bars" role="img" aria-label="${esc(s.bars.title)}: ${esc(s.bars.items.map((b) => `${b.label} ${b.value}`).join(", "))}"><h3>${esc(s.bars.title)}</h3>${s.bars.items.map((b) => `<div class="bar"><span>${esc(b.label)}</span><span class="track"><span class="fill ${esc(b.tone ?? "")}" style="width:${Math.max(0, Math.min(100, (Number(b.value) / max) * 100)) || 0}%"></span></span><span class="n">${esc(b.value)}</span></div>`).join("")}</div>` : ""}
  ${(s.tables ?? []).map(renderTable).join("")}
  ${s.bullets?.length ? `<ul class="bul">${s.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}</section>`;
}).join("")}
${m.citations.length ? `<section id="sources"><h2>Source references</h2><p class="desc">Document locations supporting the figures above.</p><ol class="cites">${m.citations.map((c) => `<li><span class="f">${esc(c.fileName)}</span> — ${esc(c.locatorLabel)}<q>${esc(c.snippet)}</q></li>`).join("")}</ol></section>` : ""}
<footer>STRATUM Enterprise Security &amp; Intelligence Platform · Report kind: ${esc(m.kind)} · Parameters: ${esc(JSON.stringify(m.params))}</footer>
</div>
<script>
document.querySelectorAll("[data-table]").forEach(function(block){
  var input=block.querySelector("[data-filter]"),tbody=block.querySelector("tbody");if(!tbody)return;
  if(input)input.addEventListener("input",function(){var t=input.value.toLowerCase();tbody.querySelectorAll("tr").forEach(function(r){r.style.display=r.textContent.toLowerCase().indexOf(t)>-1?"":"none"})});
  block.querySelectorAll("[data-sort]").forEach(function(btn){btn.setAttribute("aria-sort","none");btn.addEventListener("click",function(){
    var i=+btn.dataset.sort,n=btn.dataset.type==="n",asc=btn.getAttribute("aria-sort")!=="ascending";
    block.querySelectorAll("[data-sort]").forEach(function(b){b.setAttribute("aria-sort","none")});btn.setAttribute("aria-sort",asc?"ascending":"descending");
    var rows=Array.prototype.slice.call(tbody.rows);rows.sort(function(a,b){var x=a.cells[i].dataset.v,y=b.cells[i].dataset.v;var c=n?(parseFloat(x)||0)-(parseFloat(y)||0):x.localeCompare(y);return asc?c:-c});rows.forEach(function(r){tbody.appendChild(r)});
  })});
});
</script></body></html>`;
}
