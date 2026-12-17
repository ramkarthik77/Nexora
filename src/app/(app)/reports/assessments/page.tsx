import { Suspense } from "react";
import type { Metadata } from "next";
import { AssessmentReportsView } from "@/components/reports/assessment-reports-view";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Assessment reports" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><AssessmentReportsView /></Suspense>;
}
