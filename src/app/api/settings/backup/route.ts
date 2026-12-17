import { route } from "@/server/api";
import { createBackup, listBackups, pgDumpVersion } from "@/server/settings";

export const GET = route("admin", async () => ({ backups: listBackups(), pgDump: await pgDumpVersion(), directory: "var/backups" }));
export const POST = route("admin", async ({ user }) => createBackup(user));
