import test from "node:test";
import assert from "node:assert/strict";
import { normalizeComputerApplications } from "../application-inventory.js";
test("inventory accepts only bounded unique running identities", () => {
  const apps = normalizeComputerApplications(
    {
      structuredContent: {
        apps: [
          { name: "Brave", pid: 10, running: true, bundle_id: "com.brave.Browser" },
          { name: "Duplicate", pid: 10 },
          { name: "Closed", pid: 11, running: false },
          { name: "No PID" },
          { name: "Bad PID", pid: -1 },
          { name: "", pid: 12 },
          { name: "Editor", pid: 13, launch_path: "/Applications/Editor.app" },
        ],
      },
    },
    "darwin",
  );
  assert.deepEqual(
    apps.map((a) => a.name),
    ["Brave", "Editor"],
  );
  assert.equal(apps[0].bundleId, "com.brave.Browser");
  assert.equal(apps[1].executablePath, "/Applications/Editor.app");
  assert.ok(apps.every((a) => a.capturedAt > 0));
  assert.throws(() => normalizeComputerApplications({ isError: true }));
  assert.throws(() => normalizeComputerApplications({ content: [] }));
});
