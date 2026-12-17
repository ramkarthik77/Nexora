import { Suspense } from "react";
import type { Metadata } from "next";
import { BuildIntelligence } from "@/components/overview/build-intelligence";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Build Intelligence" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><BuildIntelligence /></Suspense>;
}
