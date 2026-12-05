import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { safeStorage } from "electron";
import type { SecretStore } from "@hayzen/server";

interface EncryptedSecretFile {
  readonly encrypted: boolean;
  readonly entries: Record<string, string>;
}

/**
 * OS keychain / DPAPI encrypted secret storage backed by Electron safeStorage
 * (fixes t3code's plaintext ServerSecretStore trap identified in U04).
 */
export function createElectronSafeStorage(dataDir: string): SecretStore {
  const filePath = join(dataDir, "secrets.enc.json");

  const readStore = (): EncryptedSecretFile => {
    if (!existsSync(filePath)) return { encrypted: true, entries: {} };
    try {
      const parsed = JSON.parse(readFileSync(filePath, "utf8")) as EncryptedSecretFile;
      return {
        encrypted: Boolean(parsed.encrypted),
        entries: parsed.entries ?? {},
      };
    } catch {
      return { encrypted: true, entries: {} };
    }
  };

  const writeStore = (data: EncryptedSecretFile): void => {
    mkdirSync(dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp`;
    writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    renameSync(tmp, filePath);
  };

  const encryptionAvailable = (): boolean => {
    try {
      return safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  };

  return {
    get isEncrypted() {
      return encryptionAvailable();
    },

    async get(key) {
      const store = readStore();
      const raw = store.entries[key];
      if (!raw) return null;
      if (store.encrypted && encryptionAvailable()) {
        try {
          return safeStorage.decryptString(Buffer.from(raw, "base64"));
        } catch {
          return null;
        }
      }
      return Buffer.from(raw, "base64").toString("utf8");
    },

    async set(key, value) {
      const canEncrypt = encryptionAvailable();
      const store = readStore();
      const encoded = canEncrypt
        ? safeStorage.encryptString(value).toString("base64")
        : Buffer.from(value, "utf8").toString("base64");
      writeStore({
        encrypted: canEncrypt,
        entries: {
          ...store.entries,
          [key]: encoded,
        },
      });
    },

    async delete(key) {
      const store = readStore();
      if (!(key in store.entries)) return;
      const next = { ...store.entries };
      delete next[key];
      writeStore({ encrypted: store.encrypted, entries: next });
    },
  };
}
