import { Suspense } from "react";
import type { Metadata } from "next";
import { EvidenceLocationsView } from "@/components/settings/evidence-locations";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Evidence locations" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><EvidenceLocationsView /></Suspense>;
}
