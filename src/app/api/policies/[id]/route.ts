import { z } from "zod";
import { route, body } from "@/server/api";
import { setPolicyActive } from "@/server/settings";

export const PATCH = route<{ id: string }>("admin", async ({ user, req, params }) => {
  const { active } = await body(req, z.object({ active: z.boolean() }));
  return setPolicyActive(user, z.string().uuid().parse(params.id), active);
});
