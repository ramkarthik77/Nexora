import { Suspense } from "react";
import type { Metadata } from "next";
import { RecoveryView } from "@/components/response/recovery-view";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Recovery readiness" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><RecoveryView /></Suspense>;
}
