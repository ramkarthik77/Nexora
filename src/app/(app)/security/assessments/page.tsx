import { Suspense } from "react";
import type { Metadata } from "next";
import { AssessmentsView } from "@/components/security/assessments-view";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Assessments" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><AssessmentsView /></Suspense>;
}
