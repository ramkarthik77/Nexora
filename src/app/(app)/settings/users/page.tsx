import { Suspense } from "react";
import type { Metadata } from "next";
import { UsersView } from "@/components/settings/users";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Users & access" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><UsersView /></Suspense>;
}
