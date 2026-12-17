import { route } from "@/server/api";
export const GET = route("viewer", async ({ user }) => ({ user }));
