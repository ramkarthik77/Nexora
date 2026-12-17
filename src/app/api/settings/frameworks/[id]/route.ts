import { z } from "zod";
import { route, body } from "@/server/api";
import { setFrameworkVersionStatus } from "@/server/settings";

export const PATCH = route<{ id: string }>("admin", async ({ user, req, params }) => {
  const { status } = await body(req, z.object({ status: z.enum(["active", "inactive"]) }));
  return setFrameworkVersionStatus(user, z.string().uuid().parse(params.id), status);
});
