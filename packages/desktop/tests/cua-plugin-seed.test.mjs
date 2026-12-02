import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

test("Cua Driver filesystem seed retains all required assets including its license", async () => {
  const root = resolve("apps/zcode-cli/packages/bootstrap/src/app");
  const output = await mkdtemp(join(tmpdir(), "zencode-cua-seed-"));
  try {
    const source = await readFile(join(root, "bundled-plugins.ts"), "utf8");
    const result = await build({
      stdin: { contents: source + '\nexport {collectFilesystemPluginFiles, findMissingOfficialPluginSeedPaths}; export {OFFICIAL_PLUGIN_DEFINITIONS} from "./official-plugin-definitions.js";', resolveDir: root, loader: "ts" },
      plugins: [{ name: "no-marketplace-write", setup(b) {
        b.onResolve({filter: /^@zcode\/adapters$/}, () => ({path: "adapters", namespace: "fixture"}));
        b.onLoad({filter: /.*/, namespace: "fixture"}, () => ({contents: 'export function writeBundledOfficialMarketplacePartitionSync(){throw new Error("unexpected write")}', loader: "js"}));
      }}],
      bundle: true, platform: "node", format: "esm", write: false,
      banner: { js: 'import {createRequire as seedCreateRequire} from "node:module"; const require=seedCreateRequire(import.meta.url);' },
    });
    const file = join(output, "seed.mjs");
    await writeFile(file, result.outputFiles[0].text);
    const mod = await import(pathToFileURL(file).href);
    const definition = mod.OFFICIAL_PLUGIN_DEFINITIONS.find(item => item.name === "computer-use");
    assert.ok(definition);
    const files = mod.collectFilesystemPluginFiles(resolve("apps/zcode-cli/packages/zcode-cua-plugin"), definition);
    assert.deepEqual(mod.findMissingOfficialPluginSeedPaths(definition, files), []);
    assert.ok(files.some(file => file.path === "LICENSE.cua-driver"));
  } finally { await rm(output, {recursive: true, force: true}); }
});
