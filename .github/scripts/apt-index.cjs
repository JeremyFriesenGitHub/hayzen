// Turns a release into an apt repository by adding two files next to the .deb: Packages (what is
// on offer, with checksums) and InRelease (the signed checksum of Packages). GitHub Releases serves
// them, so `apt upgrade` works without a server. Installed .debs find them through
// apps/desktop/resources/apt/hayzen.sources.
//
// Usage: set APT_SIGNING_KEY and HAYZEN_RELEASE_VERSION, then run node apt-index.cjs <folder> <public key file>
// See docs/operations/01_release.md.
const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

/** Runs gpg with nothing but this key in its keyring. */
function gpgWith(key, command, text) {
  const home = fs.mkdtempSync(join(tmpdir(), "hayzen-apt-"));
  const gpg = (args, input) =>
    execFileSync("gpg", ["--homedir", home, "--batch", "--quiet", ...args], {
      input,
      encoding: "utf8",
      stdio: "pipe",
    });
  try {
    gpg(["--import"], key);
    return gpg(command, text);
  } finally {
    // gpg's background process doesn't always notice that its folder is gone.
    spawnSync("gpgconf", ["--homedir", home, "--kill", "all"]);
    fs.rmSync(home, { recursive: true, force: true });
  }
}

function writeAptIndex(folder, publicKey, signingKey) {
  if (!signingKey?.trim()) {
    // Installed .debs already point apt here, so a release without these files breaks `apt update`.
    throw new Error("APT_SIGNING_KEY is not set, but the .deb tells apt to expect a signed index.");
  }
  const debs = fs.readdirSync(folder).filter((name) => name.endsWith(".deb"));
  if (debs.length !== 1) throw new Error(`Expected one .deb in ${folder}, found ${debs.length}.`);
  const path = join(folder, debs[0]);
  const deb = fs.readFileSync(path);
  const control = execFileSync("dpkg-deb", ["--field", path], { encoding: "utf8" }).trim();
  const version = process.env.HAYZEN_RELEASE_VERSION;
  if (
    !version ||
    !/^Package: hayzen$/m.test(control) ||
    !/^Architecture: amd64$/m.test(control) ||
    /^Version: (.+)$/m.exec(control)?.[1] !== version
  ) {
    throw new Error(`Expected hayzen ${version} for amd64. Refusing to sign the apt index.`);
  }
  // Under its own tag, not under "latest": apt often works from a list older than the newest
  // release, and one missing file stops the student's whole `apt upgrade`.
  const packages = `${control}
Filename: download/v${version}/${debs[0]}
Size: ${deb.length}
SHA256: ${sha256(deb)}
`;
  // Never change Origin or Label: apt then refuses the index until the student agrees.
  // Suite has to match the one in hayzen.sources.
  const release = `Origin: Hayzen
Label: Hayzen
Suite: latest/download
Architectures: amd64
Date: ${new Date().toUTCString()}
SHA256:
 ${sha256(packages)} ${Buffer.byteLength(packages)} Packages
`;
  const signed = gpgWith(signingKey, ["--clearsign"], release);
  try {
    // Older apts can't read Windows line endings, and --verify alone also accepts an expired key.
    assert.match(publicKey, /^\n*-----BEGIN PGP PUBLIC KEY BLOCK-----\n/);
    const status = gpgWith(publicKey, ["--status-fd", "1", "--verify"], signed);
    assert.match(status, /^\[GNUPG:\] GOODSIG /m);
  } catch {
    throw new Error(
      "apt would refuse this release. The public key has to be the other half of APT_SIGNING_KEY, not expired, and armored with Unix line endings.",
    );
  }

  fs.writeFileSync(join(folder, "Packages"), packages);
  fs.writeFileSync(join(folder, "InRelease"), signed);
}

const [folder, publicKeyFile] = process.argv.slice(2);
try {
  writeAptIndex(folder, fs.readFileSync(publicKeyFile, "utf8"), process.env.APT_SIGNING_KEY);
  console.log("Added Packages and InRelease for apt.");
} catch (error) {
  console.error(`::error::${error.message}`);
  process.exit(1);
}
