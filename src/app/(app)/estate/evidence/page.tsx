import { Suspense } from "react";
import type { Metadata } from "next";
import { EvidenceView } from "@/components/estate/evidence-view";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Evidence" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><EvidenceView /></Suspense>;
}
