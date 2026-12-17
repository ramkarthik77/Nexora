import { route, body } from "@/server/api";
import { createPolicyVersion, listPolicies, PolicyVersionSchema, POLICY_CONTRACTS } from "@/server/settings";

export const GET = route("viewer", async ({ user }) => ({ policies: await listPolicies(user.workspaceId), contracts: POLICY_CONTRACTS }));
export const POST = route("admin", async ({ user, req }) => createPolicyVersion(user, await body(req, PolicyVersionSchema)));
