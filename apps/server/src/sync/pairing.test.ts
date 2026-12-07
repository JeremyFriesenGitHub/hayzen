import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Script } from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import type { MaterialId } from "@hayzen/contracts";
import { importLocalMaterial } from "../materials/service.js";
import { cleanupTempDirs, connectRpc, makeTempDir, startTestServer } from "../test-support.js";
import { IPAD_MANIFEST_JSON, IPAD_PWA_HTML } from "./ipad-pwa.js";
import {
  CURSOR_STALE_MS,
  LAN_MARKER_FILE,
  PAIRING_GRANT_TTL_MS,
  createPairingService,
  listLanAddresses,
  listRankedLanAddresses,
  type DeviceCursor,
} from "./pairing.js";

afterEach(() => cleanupTempDirs());

const T0 = Date.parse("2026-11-20T14:00:00.000Z");

function makeClock(start = T0) {
  let now = start;
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("pairing grants", () => {
  it("mints short-lived URL-safe codes that redeem exactly once", () => {
    const clock = makeClock();
    const pairing = createPairingService({ dataDir: makeTempDir(), now: clock.now });

    const grant = pairing.createPairingGrant();
    expect(grant.code).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(Date.parse(grant.expiresAt)).toBe(T0 + PAIRING_GRANT_TTL_MS);
    expect(pairing.createPairingGrant().code).not.toBe(grant.code);

    const device = pairing.redeemPairingGrant(grant.code, "  Omar's iPad\u0007 ", "iPadOS");
    expect(device.deviceId).toMatch(/^dev_[a-f0-9]{16}$/);
    expect(device.deviceToken).toMatch(/^hzd_[A-Za-z0-9_-]{43}$/);
    expect(device.deviceName).toBe("Omar's iPad");
    expect(device.platform).toBe("ipados");

    expect(() => pairing.redeemPairingGrant(grant.code, "Second iPad", "ipados")).toThrow(
      expect.objectContaining({ code: "Unauthorized" }),
    );
    expect(() => pairing.redeemPairingGrant("not-a-real-code-at-all", "x", "ios")).toThrow(
      expect.objectContaining({ code: "Unauthorized" }),
    );
    expect(pairing.listDevices()).toHaveLength(1);
  });

  it("expires grants after the 5-minute TTL and burns them on failed attempts", () => {
    const clock = makeClock();
    const pairing = createPairingService({ now: clock.now });

    const stillValid = pairing.createPairingGrant();
    clock.advance(PAIRING_GRANT_TTL_MS - 1);
    expect(pairing.redeemPairingGrant(stillValid.code, "Tablet", "android").platform).toBe("android");

    const expired = pairing.createPairingGrant();
    clock.advance(PAIRING_GRANT_TTL_MS);
    expect(() => pairing.redeemPairingGrant(expired.code, "Tablet", "android")).toThrow(/expired/);

    // A grant consumed by a malformed redeem (missing name) cannot be retried.
    const burned = pairing.createPairingGrant();
    expect(() => pairing.redeemPairingGrant(burned.code, "   ", "ios")).toThrow(expect.objectContaining({ code: "Invalid" }));
    expect(() => pairing.redeemPairingGrant(burned.code, "iPhone", "ios")).toThrow(/already used/);

    expect(pairing.redeemPairingGrant(pairing.createPairingGrant().code, "Fridge", "toaster-os").platform).toBe("other");
  });
});

describe("paired device tokens", () => {
  it("persists only SHA-256 hashes atomically and verifies tokens", () => {
    const dir = makeTempDir();
    const clock = makeClock();
    const pairing = createPairingService({ dataDir: dir, now: clock.now });
    const devices = ["iPad Pro", "iPad mini", "Pixel Tablet"].map((name) =>
      pairing.redeemPairingGrant(pairing.createPairingGrant().code, name, "ipados"),
    );

    // Every token resolves to its own device (no early-exit or first-match bias).
    for (const d of devices) expect(pairing.verifyDeviceToken(d.deviceToken)?.deviceId).toBe(d.deviceId);

    const tampered = devices[0]!.deviceToken.slice(0, -1) + (devices[0]!.deviceToken.endsWith("A") ? "B" : "A");
    for (const bad of [tampered, "", "hzd_", devices[0]!.deviceToken.slice(4), `${devices[0]!.deviceToken}x`, "x".repeat(10_000)]) {
      expect(pairing.verifyDeviceToken(bad)).toBeNull();
    }

    const filePath = join(dir, "paired-devices.json");
    const raw = readFileSync(filePath, "utf8");
    for (const d of devices) {
      expect(raw).not.toContain(d.deviceToken);
      expect(raw).toContain(createHash("sha256").update(d.deviceToken).digest("hex"));
    }
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
    if (process.platform !== "win32") expect(statSync(filePath).mode & 0o777).toBe(0o600);

    // Public listing never leaks hashes.
    const listed = pairing.listDevices();
    expect(listed).toHaveLength(3);
    for (const d of listed) expect(Object.keys(d).sort()).toEqual(["deviceId", "deviceName", "lastSeenAt", "pairedAt", "platform"]);

    // Survives restart.
    const reloaded = createPairingService({ dataDir: dir, now: clock.now });
    expect(reloaded.verifyDeviceToken(devices[2]!.deviceToken)?.deviceName).toBe("Pixel Tablet");
  });

  it("updates lastSeenAt on verification", () => {
    const clock = makeClock();
    const pairing = createPairingService({ dataDir: makeTempDir(), now: clock.now });
    const d = pairing.redeemPairingGrant(pairing.createPairingGrant().code, "iPad", "ipados");
    clock.advance(90_000);
    expect(pairing.verifyDeviceToken(d.deviceToken)?.lastSeenAt).toBe(new Date(T0 + 90_000).toISOString());
    expect(pairing.listDevices()[0]!.pairedAt).toBe(new Date(T0).toISOString());
  });

  it("revokes devices durably and tolerates a corrupt store file", () => {
    const dir = makeTempDir();
    const pairing = createPairingService({ dataDir: dir });
    const keep = pairing.redeemPairingGrant(pairing.createPairingGrant().code, "Keep", "ipados");
    const drop = pairing.redeemPairingGrant(pairing.createPairingGrant().code, "Drop", "ipados");

    expect(pairing.revokeDevice(drop.deviceId)).toBe(true);
    expect(pairing.revokeDevice(drop.deviceId)).toBe(false);
    expect(pairing.verifyDeviceToken(drop.deviceToken)).toBeNull();
    expect(pairing.verifyDeviceToken(keep.deviceToken)).not.toBeNull();

    const reloaded = createPairingService({ dataDir: dir });
    expect(reloaded.verifyDeviceToken(drop.deviceToken)).toBeNull();
    expect(reloaded.listDevices().map((d) => d.deviceName)).toEqual(["Keep"]);

    writeFileSync(join(dir, "paired-devices.json"), "{not json");
    expect(createPairingService({ dataDir: dir }).listDevices()).toEqual([]);
  });
});

describe("listLanAddresses", () => {
  it("keeps private IPv4 LAN addresses and drops loopback, link-local, internal, and IPv6", () => {
    const iface = (address: string, family: string | number, internal = false) =>
      ({ address, family, internal, netmask: "255.255.255.0", mac: "00:00:00:00:00:00", cidr: null }) as never;
    const addrs = listLanAddresses({
      lo: [iface("127.0.0.1", "IPv4", true), iface("::1", "IPv6", true)],
      wifi: [iface("192.168.1.42", "IPv4"), iface("fe80::1", "IPv6")],
      ethernet: [iface("10.0.0.7", 4), iface("169.254.10.20", "IPv4")],
      vpn: [iface("192.168.1.42", "IPv4")],
      down: undefined,
    });
    expect(addrs).toEqual(["10.0.0.7", "192.168.1.42"]);
    expect(Array.isArray(listLanAddresses())).toBe(true);
  });

  it("ranks Wi-Fi and Ethernet ahead of Tailscale and virtual adapters (WSL, Hyper-V, Docker)", () => {
    const iface = (address: string) =>
      ({ address, family: "IPv4", internal: false, netmask: "255.255.255.0", mac: "00:00:00:00:00:00", cidr: null }) as never;
    const ranked = listRankedLanAddresses({
      "vEthernet (WSL (Hyper-V firewall))": [iface("172.24.80.1")],
      docker0: [iface("172.17.0.1")],
      Tailscale: [iface("100.88.12.34")],
      Ethernet: [iface("10.0.0.5")],
      "Wi-Fi": [iface("192.168.1.42")],
    });
    expect(ranked.map((r) => [r.kind, r.label, r.address])).toEqual([
      ["wifi", "Wi-Fi", "192.168.1.42"],
      ["ethernet", "Ethernet", "10.0.0.5"],
      ["vpn", "Tailscale", "100.88.12.34"],
      ["virtual", "docker0", "172.17.0.1"],
      ["virtual", "vEthernet (WSL (Hyper-V firewall))", "172.24.80.1"],
    ]);
  });
});

describe("Follow-Me cursor presence", () => {
  it("broadcasts cursor moves and prunes stale or revoked devices", () => {
    const clock = makeClock();
    const pairing = createPairingService({ now: clock.now });
    const ipad = pairing.redeemPairingGrant(pairing.createPairingGrant().code, "iPad", "ipados");
    const seen: DeviceCursor[] = [];
    const unsubscribe = pairing.subscribeCursors((c) => seen.push(c));

    pairing.updateCursor({ deviceId: ipad.deviceId, deviceName: ipad.deviceName, materialId: "mat_demo_fsm", pageNumber: 3 });
    clock.advance(1_000);
    pairing.updateCursor({ deviceId: ipad.deviceId, deviceName: ipad.deviceName, materialId: "mat_demo_fsm", pageNumber: 4 });
    expect(seen.map((c) => c.pageNumber)).toEqual([3, 4]);
    expect(pairing.getCursors()).toEqual([
      { deviceId: ipad.deviceId, deviceName: "iPad", materialId: "mat_demo_fsm", pageNumber: 4, updatedAt: new Date(T0 + 1_000).toISOString() },
    ]);

    expect(() => pairing.updateCursor({ deviceId: ipad.deviceId, deviceName: "iPad", materialId: "", pageNumber: 1 })).toThrow();
    expect(() => pairing.updateCursor({ deviceId: ipad.deviceId, deviceName: "iPad", materialId: "m", pageNumber: 0 })).toThrow();
    expect(() => pairing.updateCursor({ deviceId: ipad.deviceId, deviceName: "iPad", materialId: "m", pageNumber: 1.5 })).toThrow();

    clock.advance(CURSOR_STALE_MS + 1);
    expect(pairing.getCursors()).toEqual([]);

    pairing.updateCursor({ deviceId: ipad.deviceId, deviceName: "iPad", materialId: "mat_demo_fsm", pageNumber: 5 });
    pairing.revokeDevice(ipad.deviceId);
    expect(pairing.getCursors()).toEqual([]);

    unsubscribe();
    pairing.updateCursor({ deviceId: "desktop", deviceName: "Desktop", materialId: "mat_demo_fsm", pageNumber: 1 });
    expect(seen).toHaveLength(3);
  });
});

describe("HTTP pairing → paired device access", () => {
  it("pairs over HTTP, then lets the device stream files, sync over /rpc, and share its cursor until revoked", async () => {
    const server = await startTestServer();
    const { rpc } = server;
    const desktop = { authorization: `Bearer ${rpc.token}` };
    const json = { "content-type": "application/json" };
    try {
      // ── Grant (desktop launch token only) ──
      expect((await fetch(`${rpc.httpUrl}/pair/grant`, { method: "POST" })).status).toBe(401);
      const hostile = await fetch(`${rpc.httpUrl}/pair/grant`, {
        method: "POST",
        headers: { ...desktop, origin: "https://evil.example" },
      });
      expect(hostile.status).toBe(403);

      const preflight = await fetch(`${rpc.httpUrl}/pair/grant`, { method: "OPTIONS", headers: { origin: "app://hayzen" } });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get("access-control-allow-origin")).toBe("app://hayzen");
      expect(preflight.headers.get("access-control-allow-headers")).toContain("authorization");

      const grantRes = await fetch(`${rpc.httpUrl}/pair/grant`, { method: "POST", headers: { ...desktop, origin: "app://hayzen" } });
      expect(grantRes.status).toBe(200);
      expect(grantRes.headers.get("access-control-allow-origin")).toBe("app://hayzen");
      const grant = (await grantRes.json()) as { code: string; expiresAt: string; lanUrls: string[]; qrPayload: string };
      expect(grant.lanUrls).toEqual([]); // loopback-bound server never advertises unreachable LAN URLs
      expect(Date.parse(grant.expiresAt)).toBeGreaterThan(Date.now());
      const qr = new URL(grant.qrPayload);
      expect(qr.protocol).toBe("hayzen:");
      expect(qr.searchParams.get("code")).toBe(grant.code);

      // ── Redeem (single use) ──
      const redeem = (code: string) =>
        fetch(`${rpc.httpUrl}/pair/redeem`, {
          method: "POST",
          headers: json,
          body: JSON.stringify({ code, deviceName: "Study iPad", platform: "ipados" }),
        });
      const redeemedRes = await redeem(grant.code);
      expect(redeemedRes.status).toBe(200);
      const paired = (await redeemedRes.json()) as { deviceId: string; deviceToken: string; wsPath: string; filesPath: string };
      expect(paired).toMatchObject({ wsPath: "/rpc", filesPath: "/files" });
      const replay = await redeem(grant.code);
      expect(replay.status).toBe(401);
      expect(((await replay.json()) as { code: string }).code).toBe("Unauthorized");
      const badBody = await fetch(`${rpc.httpUrl}/pair/redeem`, { method: "POST", headers: json, body: "[1,2]" });
      expect(badBody.status).toBe(400);
      await badBody.arrayBuffer();

      const device = { authorization: `Bearer ${paired.deviceToken}` };

      // ── Device management stays desktop-only ──
      const deviceListing = await fetch(`${rpc.httpUrl}/devices`, { headers: device });
      expect(deviceListing.status).toBe(401);
      await deviceListing.arrayBuffer();
      const listed = (await (await fetch(`${rpc.httpUrl}/devices`, { headers: desktop })).json()) as {
        devices: Array<Record<string, unknown>>;
      };
      expect(listed.devices).toHaveLength(1);
      expect(listed.devices[0]).toMatchObject({ deviceId: paired.deviceId, deviceName: "Study iPad", platform: "ipados" });
      expect(JSON.stringify(listed)).not.toContain("tokenHash");

      // ── Paired device streams a PDF blob with byte ranges ──
      const mat = await importLocalMaterial(server.dir, server.store, {
        fileName: "notes.txt",
        mimeType: "text/plain",
        content: "paired-device-bytes",
        isBase64: false,
      });
      const ranged = await fetch(`${rpc.httpUrl}/files/${mat.sha256}`, { headers: { ...device, range: "bytes=0-5" } });
      expect(ranged.status).toBe(206);
      expect(await ranged.text()).toBe("paired");
      const viaQuery = await fetch(`${rpc.httpUrl}/files/${mat.sha256}?token=${encodeURIComponent(paired.deviceToken)}`);
      expect(viaQuery.status).toBe(200);
      await viaQuery.arrayBuffer();

      // ── Paired device syncs annotations over /rpc with least privilege ──
      const client = await connectRpc(rpc.wsUrl, paired.deviceToken);
      const hello = await client.call("server.hello");
      expect(hello.ok).toBe(true);
      const wipe = await client.call("data.wipeAll");
      expect(wipe.ok).toBe(false);
      if (!wipe.ok) expect(wipe.error.code).toBe("Unauthorized");
      const reveal = await client.call("mcp.revealConfig");
      expect(reveal.ok).toBe(false);

      const upsert = await client.call("annotations.upsert", {
        materialId: "mat_demo_fsm",
        pageNumber: 1,
        kind: "highlight",
        color: "green",
        tag: "key",
        quote: "Mealy machine",
        deviceId: "desktop", // spoof attempt: server attributes the op to the verified device instead
      });
      expect(upsert.ok).toBe(true);
      if (upsert.ok) {
        const { op } = upsert.result as { op: { deviceId: string; seq: number } };
        expect(op.deviceId).toBe(paired.deviceId);
        const ops = await server.store.listAnnotationOps(op.seq - 1, "mat_demo_fsm" as MaterialId);
        expect(ops[0]!.deviceId).toBe(paired.deviceId);
      }

      // ── Follow-Me cursors ──
      const moved = await fetch(`${rpc.httpUrl}/cursors`, {
        method: "POST",
        headers: { ...device, ...json },
        body: JSON.stringify({ materialId: "mat_demo_fsm", pageNumber: 2, deviceName: "Spoofed Name" }),
      });
      expect(moved.status).toBe(200);
      const badCursor = await fetch(`${rpc.httpUrl}/cursors`, {
        method: "POST",
        headers: { ...device, ...json },
        body: JSON.stringify({ materialId: "mat_demo_fsm", pageNumber: -1 }),
      });
      expect(badCursor.status).toBe(400);
      await badCursor.arrayBuffer();
      expect((await fetch(`${rpc.httpUrl}/cursors`)).status).toBe(401);
      const cursors = (await (await fetch(`${rpc.httpUrl}/cursors`, { headers: desktop })).json()) as { cursors: DeviceCursor[] };
      expect(cursors.cursors).toEqual([
        expect.objectContaining({ deviceId: paired.deviceId, deviceName: "Study iPad", materialId: "mat_demo_fsm", pageNumber: 2 }),
      ]);
      const ownView = (await (await fetch(`${rpc.httpUrl}/cursors`, { headers: device })).json()) as { cursors: DeviceCursor[] };
      expect(ownView.cursors).toHaveLength(1);

      // ── Revocation disconnects and locks the device out everywhere ──
      const revoke = await fetch(`${rpc.httpUrl}/devices/${paired.deviceId}`, { method: "DELETE", headers: desktop });
      expect(revoke.status).toBe(200);
      expect(await client.closed).toBe(4401);
      const again = await fetch(`${rpc.httpUrl}/devices/${paired.deviceId}`, { method: "DELETE", headers: desktop });
      expect(again.status).toBe(404);
      await again.arrayBuffer();

      const lockedFile = await fetch(`${rpc.httpUrl}/files/${mat.sha256}`, { headers: device });
      expect(lockedFile.status).toBe(401);
      await lockedFile.arrayBuffer();
      await expect(connectRpc(rpc.wsUrl, paired.deviceToken)).rejects.toBe(401);
      const lockedCursors = await fetch(`${rpc.httpUrl}/cursors`, { headers: device });
      expect(lockedCursors.status).toBe(401);
      await lockedCursors.arrayBuffer();

      // Desktop launch token keeps full access on the same socket path.
      const desktopClient = await connectRpc(rpc.wsUrl, rpc.token, "app://hayzen");
      expect((await desktopClient.call("settings.get")).ok).toBe(true);
      desktopClient.close();

      expect(existsSync(join(server.dir, "paired-devices.json"))).toBe(true);
    } finally {
      await server.close();
    }
  });

  it("toggles the dedicated companion-only LAN listener live without exposing desktop admin or MCP routes", async () => {
    const server = await startTestServer();
    const { rpc } = server;
    const desktop = { authorization: `Bearer ${rpc.token}` };
    const json = { "content-type": "application/json" };
    try {
      // Loopback-only by default.
      const before = (await (await fetch(`${rpc.httpUrl}/pair/status`, { headers: desktop })).json()) as {
        lanEnabled: boolean;
        lanPort: number | null;
      };
      expect(before).toMatchObject({ lanEnabled: false, lanPort: null });
      expect(existsSync(join(server.dir, LAN_MARKER_FILE))).toBe(false);

      // Keep a desktop WS open across the LAN toggle to verify loopback never drops.
      const desktopWs = await connectRpc(rpc.wsUrl, rpc.token, "app://hayzen");

      // Turn on LAN pairing via desktop-only endpoint.
      const enabledRes = await fetch(`${rpc.httpUrl}/pair/lan`, {
        method: "POST",
        headers: { ...desktop, ...json },
        body: JSON.stringify({ enabled: true }),
      });
      expect(enabledRes.status).toBe(200);
      const enabled = (await enabledRes.json()) as { lanEnabled: boolean; lanPort: number | null; lanUrls: string[] };
      expect(enabled.lanEnabled).toBe(true);
      expect(enabled.lanPort).toBeGreaterThan(0);
      expect(existsSync(join(server.dir, LAN_MARKER_FILE))).toBe(true);

      const lanBase = `http://127.0.0.1:${enabled.lanPort}`;

      // LAN listener serves /ipad, blocks desktop admin routes & /mcp, and rejects the desktop launch token.
      expect((await fetch(`${lanBase}/ipad`)).status).toBe(200);
      expect((await fetch(`${lanBase}/mcp`)).status).toBe(403);
      expect((await fetch(`${lanBase}/pair/grant`, { method: "POST", headers: desktop })).status).toBe(403);
      expect((await fetch(`${lanBase}/pair/lan`, { method: "POST", headers: { ...desktop, ...json }, body: '{"enabled":false}' })).status).toBe(403);
      expect((await fetch(`${lanBase}/devices`, { headers: desktop })).status).toBe(403);
      expect((await fetch(`${lanBase}/cursors`, { headers: desktop })).status).toBe(401);
      await expect(connectRpc(`ws://127.0.0.1:${enabled.lanPort}/rpc`, rpc.token)).rejects.toBe(401);

      // Mint grant on loopback, redeem + connect over the LAN listener.
      const grant = (await (await fetch(`${rpc.httpUrl}/pair/grant`, { method: "POST", headers: desktop })).json()) as {
        code: string;
        lanEnabled: boolean;
        lanPort: number;
      };
      expect(grant.lanEnabled).toBe(true);
      expect(grant.lanPort).toBe(enabled.lanPort);

      const redeemed = (await (
        await fetch(`${lanBase}/pair/redeem`, {
          method: "POST",
          headers: json,
          body: JSON.stringify({ code: grant.code, deviceName: "iPad", platform: "ipados" }),
        })
      ).json()) as { deviceToken: string };
      const ipadWs = await connectRpc(`ws://127.0.0.1:${enabled.lanPort}/rpc`, redeemed.deviceToken);
      expect((await ipadWs.call("server.hello")).ok).toBe(true);

      // Turning LAN off disconnects paired devices with 1001 (preserving their token), removes marker, and leaves desktop WS open.
      const disabledRes = await fetch(`${rpc.httpUrl}/pair/lan`, {
        method: "POST",
        headers: { ...desktop, ...json },
        body: JSON.stringify({ enabled: false }),
      });
      expect(disabledRes.status).toBe(200);
      expect(await ipadWs.closed).toBe(1001);
      expect(existsSync(join(server.dir, LAN_MARKER_FILE))).toBe(false);
      expect((await desktopWs.call("settings.get")).ok).toBe(true);
      desktopWs.close();
    } finally {
      await server.close();
    }
  });
});

describe("/ipad Apple Pencil companion PWA", () => {
  const inlineScript = () => {
    const m = /<script>([\s\S]*)<\/script>/.exec(IPAD_PWA_HTML);
    expect(m).not.toBeNull();
    return m![1]!;
  };

  it("is self-contained and its inline script compiles", () => {
    expect(IPAD_PWA_HTML).not.toMatch(/<script[^>]+src=/i);
    expect(IPAD_PWA_HTML).not.toMatch(/https?:\/\/(?!schemas)/i);
    expect(IPAD_PWA_HTML).not.toMatch(/[\x00-\x08\x0b\x0c\x0e-\x1f]/);
    const script = inlineScript();
    expect(() => new Function(script)).not.toThrow();
    expect(() => new Script(script, { filename: "ipad-pwa.js" })).not.toThrow();
    expect(JSON.parse(IPAD_MANIFEST_JSON)).toMatchObject({ start_url: "/ipad", display: "standalone" });
  });

  it("ships eraser, undo, lasso → Ask Desktop AI, offline queue + sinceSeq catch-up, drawer organizer, margin filters, and Follow-Me", () => {
    const html = IPAD_PWA_HTML;
    const script = inlineScript();

    // Eraser deletes intersecting strokes; Undo deletes this session's last stroke.
    expect(html).toContain('id="toolEraser"');
    expect(html).toContain('id="btnUndo"');
    expect(script).toContain("function eraseAt(");
    expect(script).toContain("function undoLast(");
    expect(script).toContain('rpc("annotations.delete", { id })');

    // Lasso saves a red "confused" highlight with a normalized bbox rect for Desktop AI.
    expect(html).toContain('id="toolLasso"');
    expect(html).toContain('id="btnAskAi"');
    expect(html).toContain('id="lassoQuestion"');
    expect(script).toContain("function lassoBounds(");
    expect(script).toContain('kind: "highlight"');
    expect(script).toContain('tag: "confused"');
    expect(script).toContain('color: "red"');
    expect(script).toContain("rects: [lassoBox]");
    expect(script).toContain("Ask AI (iPad lasso): ");

    // Offline queue in localStorage, replayed on reconnect; stream resumes from the last seen seq.
    expect(script).toContain('"hayzen_ipad_offline_queue"');
    expect(script).toContain("function flushQueue(");
    expect(script).toContain('method: "annotations.upsert"');
    expect(script).toContain("{ sinceSeq: lastSeq }");
    expect(script).toContain("if (op.seq > lastSeq) lastSeq = op.seq;");

    // Materials drawer search + course filter + By folder / By type 2-level collapsible tree.
    expect(html).toContain('id="matSearch"');
    expect(html).toContain('id="courseFilter"');
    expect(html).toContain('id="btnOrgFolder"');
    expect(html).toContain('id="btnOrgType"');
    expect(html).toContain("By folder");
    expect(html).toContain("By type");
    expect(script).toContain("function naturalCompare(");
    expect(script).toContain("function classifyMaterialCategory(");
    expect(script).toContain("function organizeCourseMaterials(");
    expect(script).toContain("function ensureActiveExpanded(");
    for (const label of [
      "Syllabus & Info",
      "Lectures & Slides",
      "Labs & Tutorials",
      "Assignments & Projects",
      "Exams & Review",
      "Other Files",
    ]) {
      expect(script).toContain(`"${label}"`);
    }
    expect(script).toContain("tree-course-btn");
    expect(script).toContain("tree-folder-btn");

    // Margin pane tag filter pills + This page / All pages scope toggle with cross-page jump.
    expect(html).toContain('id="btnScopePage"');
    expect(html).toContain('id="btnScopeAll"');
    expect(html).toContain("This page");
    expect(html).toContain("All pages");
    expect(html).toContain('id="annTagBar"');
    for (const filter of ["all", "key", "confused", "exam", "formula", "ai"]) {
      expect(html).toContain(`data-filter="${filter}"`);
    }
    expect(script).toContain("function matchesTagFilter(");
    expect(script).toContain("openMaterial(activeMat, a.pageNumber)");

    // Follow-Me cursor on material/page changes.
    expect(script).toContain('fetch("/cursors"');
    expect(script).toMatch(/async function openMaterial\([\s\S]*?broadcastCursor\(\);/);
  });

  it("organizes materials with the same natural sort and category classification as Desktop", () => {
    const script = inlineScript();
    const start = script.indexOf("const MATERIAL_CATEGORY_ORDER");
    const end = script.indexOf("function courseLabel(");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const organizerSlice = script.slice(start, end);
    const factory = new Function(
      `${organizerSlice}\nreturn { naturalCompare, classifyMaterialCategory, organizeCourseMaterials };`,
    ) as () => {
      naturalCompare: (a: string, b: string) => number;
      classifyMaterialCategory: (m: { title: string; fileName: string; modulePath?: string; mimeType?: string }) => string;
      organizeCourseMaterials: (
        items: Array<{ id: string; title: string; fileName: string; modulePath?: string; mimeType?: string }>,
        mode: "folder" | "category",
        courseCode?: string,
      ) => Array<{ id: string; label: string; category: string; items: Array<{ id: string; title: string }> }>;
    };
    const { naturalCompare, classifyMaterialCategory, organizeCourseMaterials } = factory();

    expect(["Lecture 10", "Lecture 2", "Lecture 1"].sort(naturalCompare)).toEqual([
      "Lecture 1",
      "Lecture 2",
      "Lecture 10",
    ]);
    expect(["Lab 6", "Lab 2", "Lab 10", "Lab 1"].sort(naturalCompare)).toEqual([
      "Lab 1",
      "Lab 2",
      "Lab 6",
      "Lab 10",
    ]);

    expect(classifyMaterialCategory({ title: "Course Outline", fileName: "outline.pdf" })).toBe("syllabus");
    expect(classifyMaterialCategory({ title: "Week 4 Slides", fileName: "lec4.pptx" })).toBe("lectures");
    expect(classifyMaterialCategory({ title: "Lab 3 Instructions", fileName: "lab3.pdf" })).toBe("labs");
    expect(classifyMaterialCategory({ title: "Assignment 2", fileName: "a2.pdf" })).toBe("assignments");
    expect(classifyMaterialCategory({ title: "Midterm Review", fileName: "midterm.pdf" })).toBe("exams");
    expect(classifyMaterialCategory({ title: "Dataset", fileName: "data.csv" })).toBe("other");

    const sample = [
      { id: "1", title: "Lecture 10", fileName: "lec10.pdf", modulePath: "SYSC 2310 / Lectures" },
      { id: "2", title: "Lecture 2", fileName: "lec2.pdf", modulePath: "SYSC 2310 / Lectures" },
      { id: "3", title: "Course Syllabus", fileName: "syllabus.pdf", modulePath: "SYSC 2310 / Course Info" },
      { id: "4", title: "Midterm Practice", fileName: "midterm.pdf", modulePath: "SYSC 2310 / Exams" },
    ];
    const byFolder = organizeCourseMaterials(sample, "folder", "SYSC 2310");
    expect(byFolder.map((g) => g.label)).toEqual(["Course Info", "Lectures", "Exams"]);
    expect(byFolder[1]!.items.map((m) => m.title)).toEqual(["Lecture 2", "Lecture 10"]);

    const byType = organizeCourseMaterials(sample, "category", "SYSC 2310");
    expect(byType.map((g) => g.label)).toEqual(["Syllabus & Info", "Lectures & Slides", "Exams & Review"]);
  });

  it("is served at /ipad with no-store caching", async () => {
    const server = await startTestServer();
    try {
      const res = await fetch(`${server.rpc.httpUrl}/ipad`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/html");
      expect(res.headers.get("cache-control")).toBe("no-store");
      const body = await res.text();
      expect(body).toBe(IPAD_PWA_HTML);
      const manifest = await fetch(`${server.rpc.httpUrl}/ipad/manifest.json`);
      expect(await manifest.json()).toMatchObject({ name: "Hayzen iPad Companion" });
    } finally {
      await server.close();
    }
  });
});
