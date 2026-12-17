import { Suspense } from "react";
import type { Metadata } from "next";
import { InvestigationsView } from "@/components/response/investigations-view";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Investigations" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><InvestigationsView /></Suspense>;
}
