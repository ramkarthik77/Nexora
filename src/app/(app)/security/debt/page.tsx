import { Suspense } from "react";
import type { Metadata } from "next";
import { DebtView } from "@/components/security/debt-view";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Technical debt" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><DebtView /></Suspense>;
}
