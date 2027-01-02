import { createPrivateKey, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { isIPv4, type Socket } from "node:net";
import { isAbsolute } from "node:path";
import type { Server, ServerOptions } from "node:https";

export interface CompanionTlsConfig {
  readonly managed?: boolean;
  readonly hostname: string | undefined;
  readonly bindAddress: string | undefined;
  readonly certPath: string | undefined;
  readonly keyPath: string | undefined;
}

/** Any supplied setting selects TLS, even an empty or incomplete value. Never silently downgrade. */
export function companionTlsFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): CompanionTlsConfig | undefined {
  const config: CompanionTlsConfig = {
    hostname: env.HAYZEN_COMPANION_TLS_HOST,
    bindAddress: env.HAYZEN_COMPANION_TLS_BIND,
    certPath: env.HAYZEN_COMPANION_TLS_CERT,
    keyPath: env.HAYZEN_COMPANION_TLS_KEY,
  };
  return Object.values(config).every((value) => value === undefined) ? undefined : config;
}

export const COMPANION_TLS_SETUP_ERROR =
  "Secure pairing is off. Check the private bind address and configured certificate, its exact DNS name, and private key, then try again.";

function isPrivateIpv4(address: string): boolean {
  if (!isIPv4(address)) return false;
  const [a = -1, b = -1] = address.split(".").map(Number);
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

const DNS_NAME = /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z](?:[a-z\d-]{0,61}[a-z\d])?$/;

export function loadCompanionTls(config: CompanionTlsConfig): {
  readonly hostname: string;
  readonly bindAddress: string;
  readonly options: ServerOptions;
} {
  const hostname = config.hostname?.toLowerCase();
  const { bindAddress, certPath, keyPath } = config;
  if (
    !hostname ||
    hostname.length > 253 ||
    !DNS_NAME.test(hostname) ||
    !bindAddress ||
    !isPrivateIpv4(bindAddress) ||
    !certPath ||
    !isAbsolute(certPath) ||
    !keyPath ||
    !isAbsolute(keyPath)
  ) {
    throw new Error(COMPANION_TLS_SETUP_ERROR);
  }
  try {
    const cert = readFileSync(certPath);
    const key = readFileSync(keyPath);
    const leaf = new X509Certificate(cert);
    const now = Date.now();
    if (
      leaf.ca ||
      !leaf.checkHost(hostname, { subject: "never", wildcards: false }) ||
      !leaf.checkPrivateKey(createPrivateKey(key)) ||
      now < Date.parse(leaf.validFrom) ||
      now >= Date.parse(leaf.validTo)
    ) {
      throw new Error("Invalid companion certificate");
    }
    return { hostname, bindAddress, options: { cert, key, minVersion: "TLSv1.2" } };
  } catch {
    // Errors can include configured file paths, so expose only an actionable, generic message.
    throw new Error(COMPANION_TLS_SETUP_ERROR);
  }
}

/** The first byte of every TLS connection. A plain HTTP request starts with a letter. */
const TLS_HANDSHAKE = 0x16;

/**
 * Browsers open an address typed without `https://` over plain HTTP, and a TLS port answers that
 * with nothing. Send them to the same page on `origin()`. Nothing else is served without TLS.
 */
export function redirectPlainHttp(server: Server, origin: () => string | undefined): void {
  const startTls = server.listeners("connection");
  server.removeAllListeners("connection");
  server.on("connection", (socket: Socket) => {
    socket.on("error", () => socket.destroy());
    // From when it connects, so sending a byte now and then doesn't keep it open.
    const deadline = setTimeout(() => socket.destroy(), 10_000);
    socket.once("close", () => clearTimeout(deadline));
    socket.once("readable", () => {
      const first = socket.read() as Buffer | null;
      if (first?.[0] === TLS_HANDSHAKE) {
        clearTimeout(deadline);
        socket.unshift(first);
        for (const listener of startTls) listener.call(server, socket);
        return;
      }
      const path = /^(?:GET|HEAD) (\/[!-~]*) HTTP\/1\.[01]\r\n/.exec(
        first?.toString("latin1") ?? "",
      )?.[1];
      const secure = origin();
      if (!path || !secure) {
        socket.destroy();
        return;
      }
      socket.end(
        `HTTP/1.1 307 Temporary Redirect\r\nLocation: ${secure}${path}\r\nCache-Control: no-store\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`,
      );
    });
  });
}
