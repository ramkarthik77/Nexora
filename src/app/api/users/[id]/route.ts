import { z } from "zod";
import { route, body } from "@/server/api";
import { updateMember, UpdateMemberSchema } from "@/server/settings";

export const PATCH = route<{ id: string }>("admin", async ({ user, req, params }) => updateMember(user, z.string().uuid().parse(params.id), await body(req, UpdateMemberSchema)));
