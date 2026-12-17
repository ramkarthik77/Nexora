"use client";
import * as React from "react";
import Link from "next/link";
import { FileBarChart, RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { PageSkeleton } from "@/components/estate/page-skeleton";
import { useApi } from "@/lib/use-api";
import { fmtDate } from "@/lib/utils";
import { BarList, CitationList, MetricGrid, ReportTableView, type ReportModel } from "./report-view";
import { GenerateButtons, SnapshotTable, type Snapshot } from "./report-actions";
import { ReportCatalog, type CatalogEntry } from "./catalog";


export function LeadershipView() {
  const exec = useApi<ReportModel>("/api/reports/preview?kind=executive_summary");
  const reports = useApi<{ catalog: CatalogEntry[]; snapshots: Snapshot[] }>("/api/reports");
  const m = exec.data;
  const table = (id: string) => m?.sections.flatMap((s) => s.tables ?? []).find((t) => t.id === id);
  const risk = m?.sections.find((s) => s.id === "risk");
  const phases = table("roadmap_phases");
  const empty = m && m.metrics.every((x) => x.value === 0 || x.value === "0%" || x.value === "0 / 0");

  return (
    <div data-testid="leadership-view">
      <PageHeader eyebrow="Reports" title="Leadership" description="Executive view of the estate computed live from the database: risk, evidence coverage, assessment results and the remediation plan. Every figure is exportable and traceable to source evidence."
        actions={<Button variant="secondary" size="sm" onClick={() => { exec.reload(); reports.reload(); }} aria-label="Refresh dashboard"><RefreshCw />Refresh</Button>} />

      {exec.error ? <ErrorState message={exec.error} onRetry={exec.reload} /> : !m ? <PageSkeleton /> : empty ? (
        <EmptyState icon={FileBarChart} title="No estate intelligence yet" description="The executive dashboard is computed from processed evidence. Build Estate Intelligence first; reports will then reflect your estate."
          action={<Button asChild variant="primary" size="sm"><Link href="/overview/build">Build Estate Intelligence</Link></Button>} />
      ) : (
        <div className="space-y-5">
          <Card>
            <CardHeader title="Executive security summary" description={`${m.workspace} · computed ${fmtDate(m.generatedAt, true)}`}
              action={<div className="hidden md:block"><GenerateButtons kind="executive_summary" label="Export executive summary" onGenerated={reports.reload} /></div>} />
            <CardBody className="space-y-4">
              <MetricGrid metrics={m.metrics} />
              <div className="md:hidden"><GenerateButtons kind="executive_summary" label="Export executive summary" onGenerated={reports.reload} /></div>
            </CardBody>
          </Card>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 [&>*]:min-w-0">
            {risk?.bars && (
              <Card><CardHeader title="Risk overview" description={risk.description} />
                <CardBody><BarList title={risk.bars.title} items={risk.bars.items} /></CardBody></Card>
            )}
            {phases && (
              <Card><CardHeader title="Remediation roadmap" description="Items by phase. Critical risks and remediation SLAs override quarterly planning."
                action={<Button asChild size="sm" variant="ghost"><Link href="/reports/roadmap">Open roadmap</Link></Button>} />
                <CardBody>
                  {phases.rows.every((r) => !r.count) ? <p className="text-[13px] text-fg-muted">The roadmap has not been generated yet. <Link className="text-accent hover:underline" href="/reports/roadmap">Generate it</Link> from findings, debt and evidence gaps.</p> :
                    <BarList title="Items per phase" items={phases.rows.map((r) => ({ label: String(r.phase), value: Number(r.count), tone: "accent", hint: String(r.theme) }))} />}
                </CardBody></Card>
            )}
          </div>

          {table("top_risks") && <Card><CardBody><ReportTableView table={table("top_risks")!} pageSize={5} /></CardBody></Card>}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2 [&>*]:min-w-0">
            {table("frameworks") && <Card><CardBody><ReportTableView table={table("frameworks")!} pageSize={5} /></CardBody></Card>}
            {table("gap_types") && <Card><CardBody><ReportTableView table={table("gap_types")!} pageSize={5} /></CardBody></Card>}
          </div>
          <Card><CardHeader title="Source evidence" description="Documents supporting the top risks." /><CardBody><CitationList citations={m.citations} max={6} /></CardBody></Card>
        </div>
      )}

      <section className="mt-8 space-y-3" aria-labelledby="catalog-title">
        <div>
          <h2 id="catalog-title" className="text-base font-semibold">Report catalog</h2>
          <p className="text-[13px] text-fg-muted">All reports are generated from the current database state and stored as immutable snapshots. Preview any report before exporting.</p>
        </div>
        {reports.error ? <ErrorState message={reports.error} onRetry={reports.reload} /> : reports.data ? <ReportCatalog catalog={reports.data.catalog} onGenerated={reports.reload} /> : <PageSkeleton />}
      </section>

      <section className="mt-8 space-y-3" aria-labelledby="snapshots-title">
        <h2 id="snapshots-title" className="text-base font-semibold">Generated reports</h2>
        {reports.data && <SnapshotTable snapshots={reports.data.snapshots} />}
      </section>
    </div>
  );
}
