import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, constants } from "node:fs";
import { copyFile, mkdir, mkdtemp, rename, rm, stat, link } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import assets from "./skyfallModels.json" with { type: "json" };

const exec = promisify(execFile);
type Asset = Omit<(typeof assets)[number], "url">;
async function installed(path: string, asset: Asset) {
  const info = await stat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (!info) return false;
  if (asset.files.length) {
    for (const file of asset.files) {
      const part = await stat(join(path, file));
      if (!part.isFile() || !part.size) throw new Error("Incomplete Skyfall archive");
    }
  } else if (!info.isFile() || info.size !== asset.bytes)
    throw new Error("Unexpected Skyfall model size");
  return true;
}

export async function installAsset(source: string, root: string, asset: Asset) {
  const target = join(root, asset.dest);
  if (await installed(target, asset)) return;
  const input = join(source, asset.name);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(input)) hash.update(chunk);
  if (hash.digest("hex") !== asset.sha256) throw new Error("Skyfall model checksum mismatch");
  await mkdir(dirname(target), { recursive: true });
  const tmp = await mkdtemp(join(dirname(target), ".zen-install-"));
  try {
    const staged = join(tmp, basename(target));
    if (asset.files.length) {
      await exec("/usr/bin/tar", ["-xjf", input, "-C", tmp]);
    } else {
      await copyFile(input, staged, constants.COPYFILE_FICLONE);
    }
    if (!(await installed(staged, asset))) throw new Error("Missing Skyfall model");
    // Skyfall 自己也可能正在下载。只发布完整模型，不覆盖另一进程刚安装的文件。
    if (await installed(target, asset)) return;
    if (asset.files.length) await rename(staged, target);
    else await link(staged, target);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

let pending: Promise<void> | undefined;
export function prepareSkyfallModels(source: string, root: string) {
  pending ??= (async () => {
    for (const asset of assets) await installAsset(source, root, asset);
  })().finally(() => {
    pending = undefined;
  });
  return pending;
}
