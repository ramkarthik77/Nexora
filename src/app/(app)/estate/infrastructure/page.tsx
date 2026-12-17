import { Suspense } from "react";
import type { Metadata } from "next";
import { InfrastructureView } from "@/components/estate/infrastructure-view";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Infrastructure" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><InfrastructureView /></Suspense>;
}
