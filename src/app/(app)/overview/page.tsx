import { Suspense } from "react";
import type { Metadata } from "next";
import { CommandCenter } from "@/components/overview/command-center";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Command Center" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><CommandCenter /></Suspense>;
}
