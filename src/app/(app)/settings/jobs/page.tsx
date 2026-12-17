import { Suspense } from "react";
import type { Metadata } from "next";
import { JobsView } from "@/components/settings/jobs";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Jobs" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><JobsView /></Suspense>;
}
