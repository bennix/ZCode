import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { copyFile, mkdir, rename, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import models from "../src/main/skyfallModels.json" with { type: "json" };

const run = promisify(execFile);
const cache = resolve(import.meta.dirname, "../../../.zcode-runtime/skyfall/voice-stage");
async function verified(path, asset) {
  const size = await stat(path)
    .then((s) => s.size)
    .catch((e) => {
      if (e.code !== "ENOENT") throw e;
      return 0;
    });
  if (size !== asset.bytes) return false;
  const hash = createHash("sha256");
  for await (const block of createReadStream(path)) hash.update(block);
  return hash.digest("hex") === asset.sha256;
}

// 只在构建机获取资源；正式应用的模型安装器没有联网路径。
export async function stageSkyfallModels(destination = cache) {
  await mkdir(cache, { recursive: true });
  await mkdir(destination, { recursive: true });
  for (const asset of models) {
    const path = resolve(cache, asset.name);
    if (!(await verified(path, asset))) {
      const tmp = path + ".download";
      await run("/usr/bin/curl", [
        "--proto",
        "=https",
        "-fsSL",
        "--retry",
        "2",
        "--max-time",
        "3600",
        "-o",
        tmp,
        asset.url,
      ]);
      if (!(await verified(tmp, asset)))
        throw new Error("Skyfall checksum mismatch: " + asset.name);
      await rename(tmp, path);
    }
    const output = resolve(destination, asset.name);
    if (path !== output) await copyFile(path, output, constants.COPYFILE_FICLONE);
  }
}
