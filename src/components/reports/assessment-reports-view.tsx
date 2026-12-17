"use client";
import * as React from "react";
import Link from "next/link";
import { BookCheck, ExternalLink } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { PageSkeleton } from "@/components/estate/page-skeleton";
import { useApi } from "@/lib/use-api";
import { fmtDate } from "@/lib/utils";
import { ReportBody, type ReportModel } from "./report-view";
import { GenerateButtons, SnapshotTable, type Snapshot } from "./report-actions";
import { ParamPickers, toQuery, type CatalogEntry, type ReportOptions } from "./catalog";

const ENTRY: CatalogEntry = { kind: "assessment", title: "Assessment report", purpose: "Dynamic framework results", sarif: false, params: ["frameworkVersionId", "sectionId"] };

export function AssessmentReportsView() {
  const options = useApi<ReportOptions>("/api/reports/options");
  const [params, setParams] = React.useState<Record<string, any>>({});
  const preview = useApi<ReportModel>(options.data?.frameworks.length ? `/api/reports/preview?${toQuery("assessment", params)}` : null);
  const reports = useApi<{ snapshots: Snapshot[] }>("/api/reports");
  const snapshots = (reports.data?.snapshots ?? []).filter((s) => s.kind === "assessment");

  return (
    <div data-testid="assessment-reports-view">
      <PageHeader eyebrow="Reports" title="Assessment reports" description="Framework and section results computed from control outcomes, evidence mappings and reviewer decisions. Missing evidence is reported as missing — never as a pass."
        actions={<Button asChild variant="secondary" size="sm"><Link href="/security/assessments"><ExternalLink />Open assessments</Link></Button>} />
      {options.error ? <ErrorState message={options.error} onRetry={options.reload} /> : !options.data ? <PageSkeleton /> : options.data.frameworks.length === 0 ? (
        <EmptyState icon={BookCheck} title="No frameworks imported" description="Assessment reports are generated from imported frameworks. Add a framework document to your evidence location and build intelligence, or import one under Security → Assessments."
          action={<Button asChild variant="primary" size="sm"><Link href="/security/assessments">Go to assessments</Link></Button>} />
      ) : (
        <div className="space-y-5">
          <Card>
            <CardHeader title="Scope" description="Choose a framework version and optionally a section. The preview updates from the database." />
            <CardBody className="space-y-4">
              <div className="max-w-2xl"><ParamPickers entry={ENTRY} options={options.data} value={params} onChange={setParams} /></div>
              <GenerateButtons kind="assessment" params={params} onGenerated={reports.reload} label="Generate assessment report" />
            </CardBody>
          </Card>
          {preview.error ? <ErrorState message={preview.error} onRetry={preview.reload} /> : !preview.data || preview.loading ? (
            <div className="space-y-3"><div className="grid grid-cols-2 gap-3 md:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-20" />)}</div><Skeleton className="h-72" /></div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-base font-semibold">{preview.data.title} <span className="font-normal text-fg-muted">· {preview.data.subtitle}</span></h2>
                <span className="text-xs text-fg-subtle">Computed {fmtDate(preview.data.generatedAt, true)}</span>
              </div>
              <ReportBody model={preview.data} />
            </div>
          )}
          <section className="space-y-3" aria-labelledby="assessment-snapshots">
            <h2 id="assessment-snapshots" className="text-base font-semibold">Generated assessment reports</h2>
            {reports.error ? <ErrorState message={reports.error} onRetry={reports.reload} /> : <SnapshotTable snapshots={snapshots} testId="assessment-snapshots" />}
          </section>
        </div>
      )}
    </div>
  );
}
