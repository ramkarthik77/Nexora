import { Suspense } from "react";
import type { Metadata } from "next";
import { FindingsView } from "@/components/security/findings-view";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Findings" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><FindingsView /></Suspense>;
}
