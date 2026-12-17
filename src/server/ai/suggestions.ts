import { q, one } from "../db";
import { ENTITY_TYPE_LABELS, type EntityType } from "@/lib/domain";

/** Suggested questions derived from what actually exists in the workspace. */
export async function suggestedQuestions(workspaceId: string, contextEntityId?: string | null): Promise<string[]> {
  const out: string[] = [];
  if (contextEntityId) {
    const e = await one<{ name: string; type: string }>(`select name, type from entities where id = $1 and workspace_id = $2`, [contextEntityId, workspaceId]);
    if (e) out.push(`What happens if ${e.name} fails?`, `Which findings affect ${e.name}?`, `What is ${e.name} connected to?`);
  }
  const [types, crit, fw] = await Promise.all([
    q<{ type: string; n: number }>(`select type, count(*)::int n from entities where workspace_id = $1 group by type`, [workspaceId]),
    one<{ n: number }>(`select count(*)::int n from findings where workspace_id = $1 and severity = 'critical' and status not in ('closed','false_positive','validated')`, [workspaceId]),
    one<{ name: string }>(`select f.name from frameworks f join framework_versions v on v.framework_id = f.id and v.status = 'active' where f.workspace_id = $1 order by f.created_at limit 1`, [workspaceId]),
  ]);
  const has = (t: string) => types.some((x) => x.type === t);
  if (has("dispatcher")) out.push("Which applications are at risk if our shared Dispatcher fails?");
  if (has("certificate")) out.push("Which certificates are expired?");
  if (crit?.n) out.push("Which critical findings are open?");
  if (has("privileged_account")) out.push("Which privileged accounts have no MFA?");
  if (fw) out.push(`Which controls in ${fw.name} have no evidence?`);
  out.push("What should we fix first?");
  if (has("application")) out.push("How many applications do we have?");
  else if (types.length) out.push(`How many ${(ENTITY_TYPE_LABELS[types[0].type as EntityType] ?? types[0].type).toLowerCase()}s do we have?`);
  return [...new Set(out)].slice(0, 8);
}
