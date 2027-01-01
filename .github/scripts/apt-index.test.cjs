const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

const missing = ["apt-get", "dpkg-deb", "gpg"].filter(
  (tool) => spawnSync(tool, ["--version"]).status !== 0,
);

test(
  "real apt gets the new version from a signed release, and refuses one signed with another key",
  { skip: missing.length > 0 && `needs ${missing.join(", ")}` },
  (t) => {
    process.umask(0o022); // dpkg-deb refuses a folder that only its owner can read.
    const root = fs.mkdtempSync(join(tmpdir(), "hayzen-apt-test-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const run = (command, args, env) => {
      const { status, stdout, stderr } = spawnSync(command, args, {
        cwd: root,
        encoding: "utf8",
        env: { ...process.env, LC_ALL: "C", ...env },
      });
      return { ok: status === 0, output: stdout + stderr };
    };

    const makeKey = (name) => {
      const home = join(root, name);
      fs.mkdirSync(home, { mode: 0o700 });
      const gpg = (...args) =>
        execFileSync("gpg", ["--homedir", home, "--batch", "--quiet", ...args], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        });
      // Made for one day in 2020 and extended since, but a copy from before that still says expired.
      const then = "--faked-system-time=20200101T000000";
      gpg(then, "--passphrase=", "--quick-gen-key", name, "ed25519", "sign", "1d");
      const expired = gpg("--armor", "--export");
      const [, fingerprint] = /^fpr:+(\w+):/m.exec(gpg("--with-colons", "--list-keys"));
      gpg("--quick-set-expire", fingerprint, "0");
      const key = {
        expired,
        public: gpg("--armor", "--export"),
        private: gpg("--armor", "--export-secret-keys"),
      };
      spawnSync("gpgconf", ["--homedir", home, "--kill", "all"]);
      return key;
    };
    const key = makeKey("release-key");
    const otherKey = makeKey("other-key");

    // The same addresses as on GitHub. The .deb is only at its own release's address, because apt
    // often works from a list that is older than the latest release.
    const release = join(root, "releases/download/v2.3.0");
    const latest = join(root, "releases/latest/download");
    for (const folder of [release, latest]) fs.mkdirSync(folder, { recursive: true });
    for (const file of ["Packages", "InRelease"])
      fs.symlinkSync(join(release, file), join(latest, file));
    const pkg = join(root, "pkg");
    fs.mkdirSync(join(pkg, "DEBIAN"), { recursive: true });
    fs.writeFileSync(
      join(pkg, "DEBIAN/control"),
      "Package: hayzen\nVersion: 2.3.0\nArchitecture: amd64\nMaintainer: Tést <t@example.com>\nDescription: Test\n More.\n",
    );
    const deb = join(release, "Hayzen-2.3.0-linux-amd64.deb");
    execFileSync("dpkg-deb", ["--root-owner-group", "--build", pkg, deb], { stdio: "ignore" });

    // A private apt with Hayzen 2.2.0 installed. apt reads APT_CONFIG before anything else, so its
    // Dir::Etc also keeps this computer's own sources, settings and update hooks out.
    const apt = join(root, "apt");
    for (const dir of ["apt.conf.d", "preferences.d", "sources.list.d"])
      fs.mkdirSync(join(apt, "etc", dir), { recursive: true });
    for (const dir of ["state", "cache"]) fs.mkdirSync(join(apt, dir));
    fs.writeFileSync(
      join(apt, "apt.conf"),
      `Dir::Etc "${apt}/etc";
Dir::State "${apt}/state";
Dir::State::status "${apt}/status";
Dir::Cache "${apt}/cache";
APT::Architecture "amd64";
APT::Sandbox::User "";
`,
    );
    fs.writeFileSync(
      join(apt, "status"),
      "Package: hayzen\nStatus: install ok installed\nVersion: 2.2.0\nArchitecture: amd64\nMaintainer: Test <t@example.com>\nDescription: Test\n\n",
    );
    // An empty line on top is easily left when an old key is taken out of the file.
    fs.writeFileSync(join(apt, "hayzen.asc"), `\n${key.public}`);
    // The source the .deb ships, with only the address and the key moved into this test.
    const source = join(__dirname, "../../apps/desktop/resources/apt/hayzen.sources");
    fs.writeFileSync(
      join(apt, "etc/sources.list.d/hayzen.sources"),
      fs
        .readFileSync(source, "utf8")
        .replace("https://github.com/omaribrahim6/hayzen/releases/", `file:${root}/releases/`)
        .replace("/etc/apt/keyrings/hayzen.asc", join(apt, "hayzen.asc")),
    );
    const aptGet = (...args) => run("apt-get", args, { APT_CONFIG: join(apt, "apt.conf") });
    // The same command the release workflow runs.
    const sign = (publicKey, privateKey, version = "2.3.0") => {
      fs.writeFileSync(join(root, "public.asc"), publicKey);
      const script = join(__dirname, "apt-index.cjs");
      return run(process.execPath, [script, release, join(root, "public.asc")], {
        APT_SIGNING_KEY: privateKey,
        HAYZEN_RELEASE_VERSION: version,
      });
    };

    for (const [publicKey, privateKey, error] of [
      [key.public, "", "APT_SIGNING_KEY is not set"],
      [key.public, otherKey.private, "apt would refuse this release"],
      [key.expired, key.private, "apt would refuse this release"],
      [key.public.replaceAll("\n", "\r\n"), key.private, "apt would refuse this release"],
    ]) {
      const { ok, output } = sign(publicKey, privateKey);
      assert.ok(!ok && output.startsWith(`::error::${error}`), output);
    }
    const mismatch = sign(key.public, key.private, "2.4.0");
    assert.ok(!mismatch.ok && mismatch.output.includes("Expected hayzen 2.4.0"), mismatch.output);
    assert.deepEqual(fs.readdirSync(release), ["Hayzen-2.3.0-linux-amd64.deb"]);

    const signed = sign(`\n${key.public}`, key.private);
    assert.ok(signed.ok, signed.output);
    const index = fs.readFileSync(join(release, "InRelease"), "utf8");
    assert.match(index, /^Origin: Hayzen\nLabel: Hayzen$/m);
    const update = aptGet("update");
    assert.ok(update.ok && !/^[EW]:/m.test(update.output), update.output);
    const upgrade = aptGet("--simulate", "upgrade");
    assert.match(upgrade.output, /^Inst hayzen \[2\.2\.0\] \(2\.3\.0 /m);

    const download = aptGet("download", "hayzen");
    assert.ok(download.ok, download.output);

    fs.rmSync(join(apt, "state/lists"), { recursive: true });
    assert.ok(sign(otherKey.public, otherKey.private).ok);
    const wrongKey = aptGet("update");
    assert.ok(!wrongKey.ok && /not signed/.test(wrongKey.output), wrongKey.output);
  },
);
