import { Suspense } from "react";
import type { Metadata } from "next";
import { PostureView } from "@/components/security/posture-view";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Security posture" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><PostureView /></Suspense>;
}
