import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const directory = await mkdtemp(join(tmpdir(), "zencode-desktop-types-"));
const fixture = { handlers: new Map(), filePath: join(directory, "output.pdf"), dialogs: 0 };
globalThis.desktopTypecheckFixture = fixture;
after(async () => {
  delete globalThis.desktopTypecheckFixture;
  await rm(directory, { recursive: true, force: true });
});
const result = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
export {BrowserGuestManager} from './packages/desktop/src/main/browserView/browserGuestManager.ts';
export {TaskRealtimeBus} from './packages/desktop/src/main/taskRealtimeBus.ts';
export {registerDesktopSaveFileIpcHandler} from './packages/desktop/src/main/desktopSaveFile.ts';
export {registerDesktopPrintToPdfIpcHandler} from './packages/desktop/src/main/desktopPrintToPdf.ts';
export {createDesktopTelemetryFetch} from './packages/desktop/src/main/desktopTelemetryFetch.ts';
export {normalizeDesktopUpdateManifest} from './packages/desktop/src/main/desktopUpdateManifest.ts';
export {PlatformChannels,browserTabSummarySchema} from './packages/shared/src/index.ts';
`,
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
  banner: {
    js: 'import {createRequire as fixtureCreateRequire} from "node:module"; const require=fixtureCreateRequire(import.meta.url);',
  },
  plugins: [
    {
      name: "desktop-boundaries",
      setup(b) {
        b.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "fixture" }));
        b.onResolve({ filter: /desktopOfficeExport\.js$/ }, () => ({
          path: "office",
          namespace: "fixture",
        }));
        b.onResolve({ filter: /^\.\/logger\.js$/ }, () => ({
          path: "logger",
          namespace: "fixture",
        }));
        b.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({
          contents:
            path === "electron"
              ? `
  export const ipcMain={handle:(name,handler)=>globalThis.desktopTypecheckFixture.handlers.set(name,handler)};
  export const BrowserWindow={fromWebContents:()=>null};
  export const dialog={showSaveDialog:async()=>{globalThis.desktopTypecheckFixture.dialogs++;return {filePath:globalThis.desktopTypecheckFixture.filePath,canceled:false};}};
  export const webContents={};export const session={};export class MessageChannelMain{};
  `
              : path === "office"
                ? `export const validOfficeSlideImages=()=>false;export const saveOfficeVisualDeck=()=>{throw Error('not used')};`
                : `export const logger={warn(){},info(){},error(){},debug(){}};`,
          loader: "js",
        }));
      },
    },
  ],
});
const file = join(directory, "fixture.mjs");
await writeFile(file, result.outputFiles[0].text);
const mod = await import(pathToFileURL(file).href);

test("browser summary never advertises a tab closed during asynchronous viewport lookup", async () => {
  const tab = {
    tabId: "t1",
    lifecycle: "active",
    owner: {},
    cachedUrl: "https://example.test",
    cachedTitle: "Example",
  };
  const receiver = {
    guestRecoveryFlights: new Map(),
    effectiveActiveTabId: () => "t1",
    readTabViewport: async () => {
      tab.lifecycle = "closed";
      return { width: 800, height: 600 };
    },
  };
  await assert.rejects(mod.BrowserGuestManager.prototype.summary.call(receiver, tab), /closed/);
  tab.lifecycle = "handoff";
  receiver.readTabViewport = async () => ({ width: 800, height: 600 });
  const summary = await mod.BrowserGuestManager.prototype.summary.call(receiver, tab);
  assert.equal(mod.browserTabSummarySchema.parse(summary).lifecycle, "handoff");
});

test("guest rebind rechecks mutable ownership after await", async () => {
  const guest = {};
  const tab = { lifecycle: "active", guest };
  let persisted = false;
  const receiver = {
    restoreGuestState: async () => {
      tab.guest = {};
      return true;
    },
    persistShell: async () => {
      persisted = true;
    },
    warn() {},
  };
  assert.equal(
    await mod.BrowserGuestManager.prototype.restoreReboundGuest.call(receiver, tab, guest),
    null,
  );
  assert.equal(persisted, false);
});

test("stream transport coalesces only validated text chunks and preserves other envelopes", () => {
  const bus = new mod.TaskRealtimeBus({ logger: { warn() {}, info() {} } });
  const chunk = (content, taskId = "t") => ({
    kind: "stream_event",
    event: { type: "agent_message_chunk", taskId, traceId: "r", content },
  });
  const merged = bus.coalesceOps([chunk("a"), chunk("b"), chunk("c", "other")]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].event.content, "ab");
  const large = "a".repeat(300000);
  const split = bus.splitLargeTextOps([chunk(large)]);
  assert.ok(split.length > 1);
  assert.equal(split.map((op) => op.event.content).join(""), large);
  const unknown = {
    kind: "stream_event",
    event: { type: "agent_message_chunk", taskId: "t", traceId: "r", content: { not: "text" } },
  };
  assert.deepEqual(bus.splitLargeTextOps([unknown]), [unknown]);
});

test("file delivery validates bytes and still blocks private-network downloads", async () => {
  mod.registerDesktopSaveFileIpcHandler({ warn() {} });
  const handler = fixture.handlers.get(mod.PlatformChannels.SaveFile);
  const event = { sender: {} };
  assert.deepEqual(await handler(event, { suggestedName: "empty.pdf", data: new ArrayBuffer(0) }), {
    success: false,
    error: "invalid_file_payload",
  });
  assert.equal(fixture.dialogs, 0);
  const bytes = new TextEncoder().encode("PDF fixture").buffer;
  const saved = await handler(event, { suggestedName: "report.pdf", data: bytes });
  assert.equal(saved.success, true);
  assert.equal(await readFile(fixture.filePath, "utf8"), "PDF fixture");
  const denied = await handler(event, {
    suggestedName: "blocked.pdf",
    sourceUrl: "http://localhost/private.pdf",
  });
  assert.equal(denied.success, false);
  assert.equal(denied.error, "remote_address_not_allowed");
});

test("PDF IPC returns only the selected bytes in an independent ArrayBuffer", async () => {
  mod.registerDesktopPrintToPdfIpcHandler({ warn() {} });
  const source = Buffer.from("xxPDFyy");
  const view = source.subarray(2, 5);
  const result = await fixture.handlers.get(mod.PlatformChannels.PrintToPdf)({
    sender: { id: 99, printToPDF: async () => view },
  });
  assert.equal(result.success, true);
  assert.ok(result.data instanceof ArrayBuffer);
  assert.equal(result.data.byteLength, 3);
  source.fill(0);
  assert.equal(new TextDecoder().decode(result.data), "PDF");
});

test("update metadata normalizes modern and legacy formats without dropping release channel fields", () => {
  const modern = mod.normalizeDesktopUpdateManifest({
    version: "1.2.3",
    files: [{ url: "app.dmg", sha512: "checksum" }],
    releaseDate: "2026-12-03",
    releaseNotes: "notes",
  });
  assert.equal(modern.files[0].url, "app.dmg");
  assert.equal(modern.path, "app.dmg");
  assert.equal(modern.releaseNotes, "notes");
  const legacy = mod.normalizeDesktopUpdateManifest({
    version: "1.2.3",
    path: "app.exe",
    sha2: "old-checksum",
  });
  assert.equal(legacy.files[0].sha2, "old-checksum");
  assert.equal(legacy.files[0].sha512, "");
  for (const value of [
    null,
    {},
    { version: "1.0", files: [{ url: "bad.exe" }] },
    { version: "1.0", files: [{ url: 12, sha512: "x" }] },
  ])
    assert.throws(() => mod.normalizeDesktopUpdateManifest(value));
});

test("Electron fetch adapter converts URLs but preserves Request and options", async () => {
  const calls = [];
  const fetch = mod.createDesktopTelemetryFetch({
    fetch: async (...args) => {
      calls.push(args);
      return new Response("ok");
    },
  });
  const init = { method: "GET" };
  await fetch(new URL("https://example.test/a"), init);
  assert.equal(calls[0][0], "https://example.test/a");
  assert.equal(calls[0][1], init);
  const request = new Request("https://example.test/b");
  await fetch(request);
  assert.equal(calls[1][0], request);
});
