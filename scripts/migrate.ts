import "./load-env";
import { migrate } from "../src/server/migrate";
import { closePool } from "../src/server/db";

migrate().then(async (applied) => {
  console.log(applied.length ? `Applied migrations: ${applied.join(", ")}` : "Database is up to date.");
  await closePool();
}).catch(async (e) => { console.error(e.message); await closePool(); process.exit(1); });
