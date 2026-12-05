import { spawn } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const desktopDir = resolve(here, "..");
const rootDir = resolve(desktopDir, "../..");

// 1. Build Electron main/preload/sqlite-worker
const run = (cmd, args, cwd, env = process.env) =>
  new Promise((res, rej) => {
    const child = spawn(cmd, args, { cwd, env, stdio: "inherit", shell: process.platform === "win32" });
    child.on("exit", (code) => (code === 0 ? res() : rej(new Error(`${cmd} exited ${code}`))));
  });

await run("node", ["scripts/build.mjs"], desktopDir);

// 2. Start Vite dev server for apps/web
const vite = spawn("pnpm", ["--filter", "@hayzen/web", "dev"], {
  cwd: rootDir,
  stdio: "inherit",
  shell: process.platform === "win32",
});

// Wait until Vite responds on http://127.0.0.1:5173
const devUrl = "http://127.0.0.1:5173";
for (let i = 0; i < 60; i++) {
  try {
    const r = await fetch(devUrl);
    if (r.ok) break;
  } catch {
    // waiting
  }
  await new Promise((r) => setTimeout(r, 250));
}

// 3. Launch Electron pointing at Vite dev server (always strip ELECTRON_RUN_AS_NODE if inherited)
const electronEnv = { ...process.env, HAYZEN_DEV_URL: devUrl };
delete electronEnv.ELECTRON_RUN_AS_NODE;
const electron = spawn("pnpm", ["exec", "electron", "."], {
  cwd: desktopDir,
  stdio: "inherit",
  shell: process.platform === "win32",
  env: electronEnv,
});

electron.on("exit", (code) => {
  vite.kill();
  process.exit(code ?? 0);
});
