"use client";
import * as React from "react";
import { motion } from "motion/react";
import { ChevronLeft, ChevronRight, FileText, Search } from "lucide-react";
import { useApi } from "@/lib/use-api";
import { cn, describeLocator, fmtDate, fmtRelative, titleCase } from "@/lib/utils";
import { Drawer } from "@/components/ui/drawer";
import { Badge, SeverityBadge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/inputs";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ClaimCard, capabilityName, type Claim } from "./claim-card";
import { EntityIcon, VerificationBadge, typeLabel } from "./entity-meta";
import { useDebounced } from "./use-query-param";

interface Detail {
  document: { id: string; relPath: string; fileName: string; format: string; status: string; processingStatus: string; processingMessage: string | null; classification: string | null; firstSeenAt: string; lastSeenAt: string; rootLabel: string; currentVersionId: string | null; duplicateOf: { id: string; relPath: string } | null };
  versions: { id: string; versionNo: number; contentHash: string; sizeBytes: number; modifiedAt: string | null; parsed: any; createdAt: string; segments: number; claims: number }[];
  segments: { versionId: string | null; page: number; pageSize: number; total: number; rows: { id: string; ordinal: number; kind: string; locator: unknown; text: string; claims: number }[] };
  claims: Claim[];
  entities: { id: string; type: string; name: string; verificationStatus: string; claims: number }[];
  gaps: { id: string; gapType: string; description: string; severity: string }[];
  capabilities: { capability: string; claims: number }[];
}

const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

/** Document drawer (?document=<id>): versions with hashes, extracted segments with locators, claims and produced entities. */
export function DocumentDrawer({ documentId, onClose, onSelectEntity }: { documentId: string | null; onClose: () => void; onSelectEntity: (id: string) => void }) {
  const [version, setVersion] = React.useState<string | null>(null);
  const [segPage, setSegPage] = React.useState(1);
  const [segTerm, setSegTerm] = React.useState("");
  const segQ = useDebounced(segTerm, 250);
  const [tab, setTab] = React.useState("segments");
  React.useEffect(() => { setVersion(null); setSegPage(1); setSegTerm(""); setTab("segments"); }, [documentId]);
  React.useEffect(() => setSegPage(1), [segQ, version]);
  const params = new URLSearchParams({ segmentPage: String(segPage), segmentPageSize: "20" });
  if (version) params.set("version", version);
  if (segQ) params.set("segmentQ", segQ);
  const { data, error, reload, loading } = useApi<Detail>(documentId ? `/api/documents/${documentId}?${params}` : null);
  const d = data && data.document.id === documentId ? data : null;
  const doc = d?.document;
  const pages = d ? Math.max(1, Math.ceil(d.segments.total / d.segments.pageSize)) : 1;

  return (
    <Drawer open={!!documentId} onOpenChange={(o) => !o && onClose()} width="max-w-2xl"
      title={doc ? <span className="flex items-center gap-2"><FileText className="size-4 text-accent" />{doc.fileName}</span> : "Document"}
      description={doc ? `${doc.rootLabel} / ${doc.relPath}` : undefined}>
      <div data-testid="document-drawer">
        {error && <ErrorState message={error} onRetry={reload} />}
        {!d && !error && <div className="space-y-3"><Skeleton className="h-16" /><Skeleton className="h-40" /><Skeleton className="h-40" /></div>}
        {d && doc && (
          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
            <div className="mb-4 rounded-lg border border-border p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={doc.status === "missing" ? "missing" : doc.processingStatus} label={doc.status === "missing" ? "Removed from folder" : undefined} />
                <Badge><span className="font-mono uppercase">{doc.format}</span></Badge>
                {doc.classification && <Badge tone="accent">{titleCase(doc.classification)}</Badge>}
                <span className="text-xs text-fg-subtle">First seen {fmtDate(doc.firstSeenAt)} · last seen {fmtRelative(doc.lastSeenAt)}</span>
              </div>
              {doc.processingMessage && <p className="mt-2 text-xs text-fg-muted">{doc.processingMessage}</p>}
              {doc.duplicateOf && <p className="mt-2 text-xs text-fg-muted">Identical content to <span className="font-medium text-fg">{doc.duplicateOf.relPath}</span> — not processed twice, so no duplicate intelligence was created.</p>}
              {d.capabilities.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">{d.capabilities.map((c) => <Badge key={c.capability} tone="neutral">{capabilityName(c.capability)} · {c.claims}</Badge>)}</div>
              )}
            </div>
            <Tabs value={tab} onValueChange={setTab}>
              <TabsList className="mb-3 flex w-full overflow-x-auto">
                <TabsTrigger value="segments">Segments <span className="ml-1 text-fg-subtle">{d.segments.total}</span></TabsTrigger>
                <TabsTrigger value="claims">Claims <span className="ml-1 text-fg-subtle">{d.claims.length}</span></TabsTrigger>
                <TabsTrigger value="entities">Entities <span className="ml-1 text-fg-subtle">{d.entities.length}</span></TabsTrigger>
                <TabsTrigger value="versions" data-testid="tab-versions">Versions <span className="ml-1 text-fg-subtle">{d.versions.length}</span></TabsTrigger>
              </TabsList>
              <TabsContent value="segments">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <div className="relative min-w-[180px] flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
                    <Input aria-label="Search segments" value={segTerm} onChange={(e) => setSegTerm(e.target.value)} placeholder="Search extracted text…" className="pl-8" />
                  </div>
                  {d.versions.length > 1 && (
                    <Select aria-label="Document version" value={d.segments.versionId ?? ""} onChange={(e) => setVersion(e.target.value)}>
                      {d.versions.map((v) => <option key={v.id} value={v.id}>Version {v.versionNo}{v.id === doc.currentVersionId ? " (current)" : ""}</option>)}
                    </Select>
                  )}
                </div>
                {d.segments.rows.length === 0 ? (
                  <EmptyState title={segQ ? "No matching segments" : "No extracted segments"} description={segQ ? "No extracted text matches this search." : doc.processingStatus === "parsed" ? "This version produced no citable segments." : "This document could not be parsed, so no content was extracted. See the processing message above."} />
                ) : (
                  <ol className={cn("space-y-1.5", loading && "opacity-60")}>
                    {d.segments.rows.map((s) => (
                      <li key={s.id} className="rounded-lg border border-border px-3 py-2">
                        <div className="mb-1 flex flex-wrap items-center gap-2 text-[11px] text-fg-subtle">
                          <span className="font-mono">#{s.ordinal}</span><Badge>{s.kind}</Badge>
                          <span className="rounded bg-bg-subtle px-1.5 py-0.5 font-mono">{describeLocator(s.locator)}</span>
                          {s.claims > 0 && <span className="ml-auto text-accent">{s.claims} claim{s.claims > 1 ? "s" : ""}</span>}
                        </div>
                        <p className="line-clamp-4 whitespace-pre-wrap break-words text-xs text-fg-muted">{s.text}</p>
                      </li>
                    ))}
                  </ol>
                )}
                {d.segments.total > d.segments.pageSize && (
                  <div className="mt-2 flex items-center justify-end gap-1 text-xs text-fg-muted">
                    <Button size="icon" variant="ghost" aria-label="Previous segments" disabled={segPage <= 1} onClick={() => setSegPage(segPage - 1)}><ChevronLeft /></Button>
                    <span className="tabular-nums">{segPage} / {pages}</span>
                    <Button size="icon" variant="ghost" aria-label="Next segments" disabled={segPage >= pages} onClick={() => setSegPage(segPage + 1)}><ChevronRight /></Button>
                  </div>
                )}
              </TabsContent>
              <TabsContent value="claims">
                {d.claims.length ? <div className="space-y-2">{d.claims.map((c) => <ClaimCard key={c.id} claim={c} showSubject />)}</div>
                  : <EmptyState title="No claims" description="No structured claims were extracted from this document." />}
              </TabsContent>
              <TabsContent value="entities">
                {d.entities.length ? (
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {d.entities.map((e) => (
                      <li key={e.id}><button onClick={() => onSelectEntity(e.id)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-bg-subtle cursor-pointer">
                        <EntityIcon type={e.type} className="text-fg-muted" /><span className="min-w-0 flex-1 truncate font-medium">{e.name}</span>
                        <span className="text-xs text-fg-subtle">{typeLabel(e.type)}</span><VerificationBadge status={e.verificationStatus} />
                        <span className="w-14 text-right text-xs tabular-nums text-fg-muted">{e.claims} claim{e.claims > 1 ? "s" : ""}</span>
                      </button></li>
                    ))}
                  </ul>
                ) : <EmptyState title="No entities" description="This document did not produce any estate entities." />}
                {d.gaps.length > 0 && (
                  <div className="mt-4">
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Open gaps on these entities</h3>
                    <ul className="space-y-1.5">{d.gaps.map((g) => <li key={g.id} className="flex items-start gap-2 rounded-lg border border-border px-3 py-2 text-sm"><SeverityBadge severity={g.severity} /><div><p className="font-medium">{titleCase(g.gapType)}</p><p className="text-xs text-fg-muted">{g.description}</p></div></li>)}</ul>
                  </div>
                )}
              </TabsContent>
              <TabsContent value="versions">
                <ol className="relative ml-2 border-l border-border">
                  {d.versions.map((v) => (
                    <li key={v.id} className="mb-4 ml-4" data-testid="document-version" data-current={v.id === doc.currentVersionId || undefined}>
                      <span className={cn("absolute -left-[5px] mt-1.5 size-2.5 rounded-full border-2 border-panel", v.id === doc.currentVersionId ? "bg-accent" : "bg-fg-subtle")} />
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-medium">Version {v.versionNo}</span>{v.id === doc.currentVersionId && <Badge tone="accent">Current</Badge>}
                        <span className="text-xs text-fg-subtle">ingested {fmtDate(v.createdAt, true)}</span>
                      </div>
                      <p className="mt-1 break-all font-mono text-[11px] text-fg-muted" title="SHA-256 content hash">sha256 {v.contentHash}</p>
                      <p className="mt-0.5 text-xs text-fg-subtle">{fmtBytes(v.sizeBytes)}{v.modifiedAt ? ` · modified ${fmtDate(v.modifiedAt)}` : ""} · {v.segments} segments · {v.claims} claims
                        {v.parsed?.warnings?.length ? ` · ${v.parsed.warnings.length} warning(s)` : ""}</p>
                      {v.parsed?.warnings?.length > 0 && <ul className="mt-1 list-disc pl-4 text-[11px] text-medium">{v.parsed.warnings.slice(0, 5).map((w: string, i: number) => <li key={i}>{w}</li>)}</ul>}
                    </li>
                  ))}
                </ol>
                {!d.versions.length && <EmptyState title="No versions" description="The file was discovered but its content could not be read, so no version was stored." />}
              </TabsContent>
            </Tabs>
          </motion.div>
        )}
      </div>
    </Drawer>
  );
}
