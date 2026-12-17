import { route, body } from "@/server/api";
import { createMember, CreateUserSchema, listMembers } from "@/server/settings";

export const GET = route("admin", async ({ user }) => ({ members: await listMembers(user), me: user.id }));
export const POST = route("admin", async ({ user, req }) => createMember(user, await body(req, CreateUserSchema)));
