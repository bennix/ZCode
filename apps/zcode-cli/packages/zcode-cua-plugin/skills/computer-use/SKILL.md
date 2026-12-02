---
name: computer-use
description: Control macOS, Windows and Linux desktop apps using ZenCode's embedded Cua Driver. Main agent only; requires the user's enabled Computer Use entry.
---

# Computer Use — Cua Driver

Every Node REPL call imports the client (each call starts fresh):

```js
const { join } = await import("node:path");
const { pathToFileURL } = await import("node:url");
const root = process.env.ZCODE_CUA_PLUGIN_ROOT;
if (!root) throw new Error("Computer Use plugin is not enabled");
const { setupComputerUseRuntime } = await import(pathToFileURL(join(root, "scripts", "computer-use-client.mjs")).href);
const computerUse = setupComputerUseRuntime({ globals: globalThis });
```

1. Discover only needed schemas: `await computerUse.platformTools(["check_permissions", "list_apps", "list_windows", "get_window_state"])`.
2. On macOS, check permissions with `await computerUse.permissions()`; missing grants require the user to open ZenCode settings. On Windows/Linux, follow advertised schemas and report platform readiness errors. Never bypass a denial.
3. Find the exact app/window. Observe with `platformCall("get_window_state", {pid, window_id, query: "Save", max_elements: 100})`. Widen only if necessary. Use returned tokens, never invented indexes.
4. Read action schemas by name. Prefer `run_steps` for known actions, with `steps:[{tool:"click",args:{element_token:token}}]` and `observe:{}`. ZenCode supports only this explicit step format. Do not pass `session`; ZenCode owns it.
5. Repeat reads use `since:"latest"`. Preserve fresh target and capture evidence for pixel actions. Verify the actual requested outcome before declaring completion.
6. `await computerUse.stop()` releases only this task's session.

`platformCall` emits all structured content and screenshots. Do not parse the first text block as JSON: Driver text is human-readable. Use `nodeRepl.write` only for brief status.

Unknown, interrupted, partial, stale-token, or unverifiable outcomes require a new observation, never blind retries. A batch stops at the first failing step. Keep one controller for a shared desktop; sessions do not isolate the user's focus. Shell/configuration/history tools and arbitrary scripts are deliberately unavailable. Browser automation remains in the separate Browser Use entry. Do not use shell, AppleScript, or a standalone Driver daemon to bypass ZenCode's enabled-plugin boundary.
