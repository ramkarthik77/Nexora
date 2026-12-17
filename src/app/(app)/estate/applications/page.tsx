import { Suspense } from "react";
import type { Metadata } from "next";
import { ApplicationsView } from "@/components/estate/applications-view";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Applications" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><ApplicationsView /></Suspense>;
}
