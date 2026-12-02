import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { chmod, copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const run = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const version = "0.71.1";
const rawPlatform = process.env.ZCODE_TARGET_OS || process.platform;
const platform = ({windows:"win32", win:"win32", mac:"darwin", macos:"darwin", osx:"darwin"})[rawPlatform] ?? rawPlatform;
const rawArch = process.env.ZCODE_TARGET_ARCH || process.arch;
const arch = ({x86_64:"x64", amd64:"x64", aarch64:"arm64"})[rawArch] ?? rawArch;
const assets = {
  "darwin-arm64": ["darwin-universal-binary.tar.gz", "06107479f23cd9cf868d285833496173ef582db2d7fa64c71fb8302d5a8273c4"],
  "darwin-x64": ["darwin-universal-binary.tar.gz", "06107479f23cd9cf868d285833496173ef582db2d7fa64c71fb8302d5a8273c4"],
  "linux-arm64": ["linux-arm64-binary.tar.gz", "ee24e69365db48426ba9dbd4201f339a7a08e4f0e3f7d501fd7d4f6f808d2779"],
  "linux-x64": ["linux-x86_64-binary.tar.gz", "dd0bb3b33c58e7dd4a9157fcd37671c82d3f06c2f617afd14ead8e593a378a1c"],
  "win32-arm64": ["windows-arm64-binary.zip", "6c9b544171c09f50ddb4909dd0a138a84dc2d01fec0c103ad14aaf7853e16f23"],
  "win32-x64": ["windows-x86_64-binary.zip", "e588382f657eb35c76fa036ef13f6d24e47d254772a31b3b7e78c36e9fb6fe26"],
};
const asset = assets[`${platform}-${arch}`];
if (!asset) throw new Error(`Unsupported Cua Driver target: ${platform}/${arch}`);
const name = `cua-driver-rs-${version}-${asset[0]}`;
const response = await fetch(`https://github.com/trycua/cua/releases/download/cua-driver-rs-v${version}/${name}`, {signal: AbortSignal.timeout(120000)});
if (!response.ok) throw new Error(`Cua Driver download failed: ${response.status}`);
const bytes = Buffer.from(await response.arrayBuffer());
if (createHash("sha256").update(bytes).digest("hex") !== asset[1]) throw new Error("Cua Driver archive integrity mismatch");
const temporary = await mkdtemp(join(tmpdir(), "zencode-cua-driver-"));
try {
  const archive = join(temporary, name);
  await writeFile(archive, bytes);
  // Only extract the pinned executable; SDK libraries and standalone app are not shipped.
  const binary = platform === "win32" ? "cua-driver.exe" : "cua-driver";
  if (name.endsWith(".zip") && process.platform !== "win32") await run("unzip", ["-q", archive, binary, "-d", temporary]);
  else await run("tar", ["-xf", archive, "-C", temporary, binary]);
  const directory = join(root, "bin", `${({darwin:"macos", win32:"windows", linux:"linux"})[platform]}-${arch}`);
  await mkdir(directory, {recursive:true});
  await copyFile(join(temporary, binary), join(directory, binary));
  await chmod(join(directory, binary), 0o755);
  console.log(`Bundled Cua Driver ${version}: ${platform}/${arch}`);
} finally { await rm(temporary, {recursive:true, force:true}); }
