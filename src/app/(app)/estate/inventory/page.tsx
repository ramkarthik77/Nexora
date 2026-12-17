import { Suspense } from "react";
import type { Metadata } from "next";
import { InventoryView } from "@/components/estate/inventory-view";
import { PageSkeleton } from "@/components/estate/page-skeleton";

export const metadata: Metadata = { title: "Inventory" };

export default function Page() {
  return <Suspense fallback={<PageSkeleton />}><InventoryView /></Suspense>;
}
