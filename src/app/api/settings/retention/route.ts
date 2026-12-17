import { route } from "@/server/api";
import { applyRetention } from "@/server/settings";

export const POST = route("admin", async ({ user }) => applyRetention(user));
