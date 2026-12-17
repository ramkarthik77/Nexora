import { Suspense } from "react";
import type { Metadata } from "next";
import { FrameworksSettingsView } from "@/components/settings/frameworks";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Frameworks" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><FrameworksSettingsView /></Suspense>;
}
