import { route } from "@/server/api";
import { reviewQueue } from "@/server/pipeline/review-service";
import { page } from "./params";

export const GET = route("viewer", async ({ user, req }) => reviewQueue(user.workspaceId, page(req)));
