import { z } from "zod";
import { route } from "@/server/api";
import { retryJob } from "@/server/settings";

export const POST = route<{ id: string }>("admin", async ({ user, params }) => retryJob(user, z.string().uuid().parse(params.id)));
