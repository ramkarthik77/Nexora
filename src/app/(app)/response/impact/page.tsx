import { Suspense } from "react";
import type { Metadata } from "next";
import { ImpactView } from "@/components/response/impact-view";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Impact analysis" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><ImpactView /></Suspense>;
}
