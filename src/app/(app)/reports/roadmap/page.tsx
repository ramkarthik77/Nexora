import { Suspense } from "react";
import type { Metadata } from "next";
import { RoadmapView } from "@/components/reports/roadmap-view";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Remediation roadmap" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><RoadmapView /></Suspense>;
}
