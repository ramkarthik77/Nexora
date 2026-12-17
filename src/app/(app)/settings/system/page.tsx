import { Suspense } from "react";
import type { Metadata } from "next";
import { SystemView } from "@/components/settings/system";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "System" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><SystemView /></Suspense>;
}
