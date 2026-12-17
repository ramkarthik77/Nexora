import { Suspense } from "react";
import type { Metadata } from "next";
import { DataBackupView } from "@/components/settings/data-backup";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Data & backup" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><DataBackupView /></Suspense>;
}
