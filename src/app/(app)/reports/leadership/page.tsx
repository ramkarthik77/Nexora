import { Suspense } from "react";
import type { Metadata } from "next";
import { LeadershipView } from "@/components/reports/leadership-view";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Leadership reports" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><LeadershipView /></Suspense>;
}
