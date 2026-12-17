import { Suspense } from "react";
import type { Metadata } from "next";
import { GraphExplorer } from "@/components/graph/graph-explorer";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Knowledge graph" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><GraphExplorer /></Suspense>;
}
