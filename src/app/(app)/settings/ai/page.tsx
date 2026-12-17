import { Suspense } from "react";
import type { Metadata } from "next";
import { AiProviderView } from "@/components/settings/ai-provider";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "AI provider" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><AiProviderView /></Suspense>;
}
