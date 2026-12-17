import { z } from "zod";
import { DEBT_AREAS, DEBT_EFFORTS, DEBT_PRIORITIES, DEBT_STATUSES } from "@/lib/security-domains";

const areaIds = DEBT_AREAS.map((a) => a.id) as [string, ...string[]];
const opt = (max: number) => z.string().max(max).nullable().optional();

export const DebtCreate = z.object({
  area: z.enum(areaIds),
  title: z.string().trim().min(3, "Title needs at least 3 characters").max(300),
  description: opt(8000), owner: opt(200), businessImpact: opt(4000),
  effort: z.enum(DEBT_EFFORTS).nullable().optional(),
  priority: z.enum(DEBT_PRIORITIES),
  acceptanceCriteria: opt(8000),
  dependsOn: z.array(z.string().uuid()).max(50).optional(),
  entityId: z.string().uuid().nullable().optional(),
});
export const DebtPatch = DebtCreate.partial().extend({ status: z.enum(DEBT_STATUSES).optional() });
