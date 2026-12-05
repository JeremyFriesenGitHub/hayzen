import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { SecretStore } from "../interfaces.js";

/**
 * Plaintext local fallback SecretStore used ONLY when running @hayzen/server standalone in dev.
 * In Electron Desktop, apps/desktop injects ElectronSafeStorage (DPAPI / Keychain / libsecret).
 */
export function createDevFileSecretStore(dataDir: string): SecretStore {
  const filePath = join(dataDir, "dev-secrets.UNENCRYPTED.json");

  const readAll = (): Record<string, string> => {
    if (!existsSync(filePath)) return {};
    try {
      return JSON.parse(readFileSync(filePath, "utf8")) as Record<string, string>;
    } catch {
      return {};
    }
  };

  const writeAll = (data: Record<string, string>): void => {
    mkdirSync(dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp`;
    writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    renameSync(tmp, filePath);
    try {
      chmodSync(filePath, 0o600);
    } catch {
      // Windows ignores POSIX chmod
    }
  };

  return {
    isEncrypted: false,
    async get(key) {
      return readAll()[key] ?? null;
    },
    async set(key, value) {
      const data = readAll();
      data[key] = value;
      writeAll(data);
    },
    async delete(key) {
      const data = readAll();
      if (key in data) {
        delete data[key];
        writeAll(data);
      }
    },
  };
}
