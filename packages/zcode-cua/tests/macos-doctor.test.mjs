import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readMacComputerUseDoctor, resolveMacComputerUseExecutablePath } from "../index.js";

test("macOS settings reads the packaged executor diagnosis without opening onboarding", async () => {
  const root = await mkdtemp(join(tmpdir(), "zencode-mac-cua-doctor-"));
  const executable = resolveMacComputerUseExecutablePath(root, "arm64");
  try {
    await mkdir(join(root, "bin", "macos-arm64"), { recursive: true });
    await writeFile(
      executable,
      `#!/usr/bin/env node
const readline = require('node:readline');
(async()=>{for await(const line of readline.createInterface({input:process.stdin})) {
 const q=JSON.parse(line); if(!('id' in q))continue;
 let result={protocolVersion:'2025-06-18'};
 if(q.method==='tools/list')result={tools:[{name:'check_permissions',inputSchema:{properties:{session:{}}}}]};
 if(q.method==='tools/call') {
  if(q.params.name==='check_permissions' && q.params.arguments.prompt!==false)process.exit(17);
  result={content:[],structuredContent:{accessibility:true,screen_recording:false}};
 }
 process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:q.id,result})+'\\n');
}})();
`,
    );
    await chmod(executable, 0o755);
    const diagnosis = await readMacComputerUseDoctor({ pluginRoot: root, arch: "arm64" });
    assert.deepEqual(diagnosis.permissions, { accessibility: true, screenRecording: false });
    assert.equal(diagnosis.screenLocked, undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
