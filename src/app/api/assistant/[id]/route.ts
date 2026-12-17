import { route } from "@/server/api";
import { HttpError } from "@/server/auth";
import { deleteConversation, getConversation } from "@/server/ai/orchestrator";

const uuid = (id: string) => { if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "Conversation not found."); return id; };
export const GET = route<{ id: string }>("viewer", async ({ user, params }) => getConversation(user, uuid(params.id)));
export const DELETE = route<{ id: string }>("viewer", async ({ user, params }) => { await deleteConversation(user, uuid(params.id)); return { ok: true }; });
