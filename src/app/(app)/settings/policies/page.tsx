import { Suspense } from "react";
import type { Metadata } from "next";
import { PoliciesView } from "@/components/settings/policies";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Policies" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><PoliciesView /></Suspense>;
}
