import { homedir } from "node:os";
import { join } from "node:path";
import { createServer } from "./server.js";

const dataDir = process.env.HAYZEN_DATA_DIR ?? join(homedir(), ".hayzen-dev");
const port = process.env.HAYZEN_PORT ? Number(process.env.HAYZEN_PORT) : 3793;
const token = process.env.HAYZEN_TOKEN ?? "hayzen-dev-token";

const server = await createServer({
  dataDir,
  port,
  token,
});

console.log(`Hayzen server listening on ${server.wsUrl}`);
console.log(`Dev token: ${server.token}`);
console.log(`Data dir: ${dataDir}`);

const shutdown = async () => {
  await server.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
