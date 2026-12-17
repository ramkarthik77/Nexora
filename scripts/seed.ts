import "./load-env";
import { migrate } from "../src/server/migrate";
import { seed, DEMO_USERS, DEMO_PASSWORD } from "../src/server/seed";
import { closePool } from "../src/server/db";

(async () => {
  await migrate();
  const r = await seed({ estatePath: process.argv[2] });
  console.log(`Seeded workspace ${r.workspaceId}. Users: ${DEMO_USERS.map((u) => `${u.email} (${u.role})`).join(", ")}; password: ${DEMO_PASSWORD}`);
  await closePool();
})().catch(async (e) => { console.error(e); await closePool(); process.exit(1); });
