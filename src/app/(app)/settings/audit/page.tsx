import { Suspense } from "react";
import type { Metadata } from "next";
import { AuditLogView } from "@/components/settings/audit-log";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Audit log" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><AuditLogView /></Suspense>;
}
