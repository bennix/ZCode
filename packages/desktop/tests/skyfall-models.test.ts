import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installAsset } from "../src/main/skyfallModels.js";
test("offline seed checks hashes, reuses complete models and protects prior files", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "skyfall-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const target = join(root, "models");
  const asset = {
    name: "test",
    dest: "voice/test",
    bytes: 3,
    sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    files: [],
  };
  await writeFile(join(root, "test"), "bad");
  await assert.rejects(installAsset(root, target, asset), /checksum/);
  await assert.rejects(readFile(join(target, asset.dest)), { code: "ENOENT" });
  await writeFile(join(root, "test"), "abc");
  await installAsset(root, target, asset);
  await rm(join(root, "test"));
  await installAsset(root, target, asset);
  await writeFile(join(target, asset.dest), "mine");
  await assert.rejects(installAsset(root, target, asset));
  assert.equal(await readFile(join(target, asset.dest), "utf8"), "mine");
});

test("standard release contains only the three offline speech assets", async () => {
  const { default: assets } = await import("../src/main/skyfallModels.json", {
    with: { type: "json" },
  });
  assert.equal(assets.length, 3);
  assert.ok(assets.every((asset) => asset.dest.startsWith("voice/")));
  assert.ok(assets.some((asset) => asset.name.includes("parakeet")));
  assert.ok(assets.some((asset) => asset.name.includes("silero")));
  assert.ok(assets.some((asset) => asset.name.includes("osx-arm64")));
});
