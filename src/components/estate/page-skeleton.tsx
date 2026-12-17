import { Skeleton } from "@/components/ui/states";

export function PageSkeleton() {
  return (
    <div aria-busy className="space-y-4">
      <Skeleton className="h-3 w-20" /><Skeleton className="h-7 w-64" /><Skeleton className="h-4 w-96 max-w-full" />
      <div className="grid gap-3 pt-2 sm:grid-cols-2 lg:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24" />)}</div>
      <Skeleton className="h-72" />
    </div>
  );
}
