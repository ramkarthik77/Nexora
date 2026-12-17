import { Suspense } from "react";
import type { Metadata } from "next";
import { PriorityActionsView } from "@/components/overview/priority-actions";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Priority actions" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><PriorityActionsView /></Suspense>;
}
