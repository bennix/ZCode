import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, copyFile } from "node:fs/promises";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
const run = promisify(execFile);
const cache = resolve(import.meta.dirname, "../../../.zcode-runtime/skyfall");
const hash = "5c70bebb049767918d07a9327dd19b687f6e2b28b49731ad503b0490ebd09cbb";
export async function stageSkyfall(destination = cache) {
  const work = await mkdtemp(resolve(tmpdir(), "zen-skyfall-"));
  const image = resolve(work, "release.dmg");
  const mount = resolve(work, "volume");
  let mounted = false;
  try {
    await mkdir(cache, { recursive: true });
    const cached = resolve(cache, "zc-skyfall-031.dmg");
    try {
      await copyFile(cached, image);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      await run("/usr/bin/curl", [
        "--proto",
        "=https",
        "-fsSL",
        "--max-time",
        "300",
        "https://github.com/PycKamil/skyfall/releases/download/v0.3.1/Skyfall-0.3.1.dmg",
        "-o",
        image,
      ]);
    }
    if (
      createHash("sha256")
        .update(await readFile(image))
        .digest("hex") !== hash
    )
      throw Error("Skyfall DMG checksum mismatch");
    await copyFile(image, cached);
    await run("/usr/bin/hdiutil", [
      "attach",
      "-readonly",
      "-nobrowse",
      "-mountpoint",
      mount,
      image,
    ]);
    mounted = true;
    const src = resolve(mount, "Skyfall.app");
    await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", src]);
    await mkdir(destination, { recursive: true });
    const target = resolve(destination, "Skyfall.app");
    await run("/usr/bin/ditto", [src, target]);
    await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", target]);
  } finally {
    if (mounted) await run("/usr/bin/hdiutil", ["detach", mount]);
    await rm(work, { recursive: true, force: true });
  }
}
