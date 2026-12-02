# Cua Driver migration

## Product rules

ZenCode's existing Computer Use entry enables the trycua/cua Driver backend on macOS,
Windows and Linux. No second agent or model is introduced. The browser-control entry
remains separate. No cloud account, shared daemon, or permission bypass is enabled.
The bundled executable is version/hash pinned; missing assets fail explicitly.

## Ownership and protocol

The existing Node REPL broker remains the authorization boundary. The runtime owns
one private stdio Driver process and generated Driver session per
`workspaceKey + remoteSessionId + sessionId`. User arguments cannot select sessions.
Only main-agent calls are accepted. Calls are serialized; closing invalidates queued
work before disposal. A canceled/failed action is never retried automatically.

```mermaid
sequenceDiagram
  participant Agent
  participant Broker as Existing enabled-plugin broker
  participant Runtime as ZenCode Cua runtime
  participant Driver as Private Cua Driver
  Agent->>Broker: platform.describe / platform.call
  Broker->>Runtime: admitted request + trusted workspace/session
  Runtime->>Driver: serialize, inject generated session, MCP call
  Driver-->>Runtime: snapshot/token/result (including failure evidence)
  Runtime-->>Agent: unchanged structured content and images
  Agent->>Runtime: stop / cancellation
  Runtime->>Driver: invalidate queue, end session, terminate private process
```

Use MCP initialize revision 2025-06-18. Expose a fixed desktop-only allowlist,
intersected with advertised tools; tool schemas can be requested by name. Do not
expose shell, browser-profile grants, configuration, history or arbitrary scripts.
Native snapshot-bound tokens, exact targets and capture validation remain Driver's
responsibility. Preserve structuredContent and error/verification metadata.
Observe narrowly, use `since: latest` for follow-up reads, and batch known actions
through validated `run_steps`; never replay unknown outcomes.

## Permissions and deployment

Spawn the bundled Driver directly with `mcp --direct --embedded`, standard mode,
without inherited approval-bypass flags. ZenCode owns macOS permission prompts;
model calls can only check grants without prompting. The desktop settings setup
route may explicitly request grants. Keep the executable outside ASAR and preserve
existing signing/notarization pipeline. Linux/Windows GUI support depends on the
upstream platform backend and active desktop session; do not claim cross-platform
GUI verification from macOS unit tests.

## Acceptance

- Disabled plugin and subagents cannot acquire the runtime.
- All supported OSes select Driver; no old-executor fallback.
- Session injection, queue ordering, close-during-start, cancellation and disposal
  are covered with an MCP fixture, including no automatic retry.
- Unknown tools and nested batch tools/session overrides are rejected.
- Tool discovery is bounded and full MCP output survives forwarding.
- Real packaged Driver negotiates and returns a read-only permission result.
- Typecheck, lint, architecture and targeted tests are actually executed.

## Verification — 2026-12-03

- 22 focused Node tests passed (runtime/transport, client, permissions, plugin seeding).
- Real macOS AppKit fixture passed: observe exact window, set text by token, observe,
  click by token, assert the fixture's output file. No model API was called.
- Packaged macOS Driver MCP handshake passed. The Node REPL host bundle built and
  contains the Driver backend without the historical maka.cu/2 runtime.
- Pinned macOS arm64 (universal binary), Windows x64 and Linux x64 asset builds
  succeeded with SHA-256 validation. Windows/Linux desktop E2E scripts are migrated
  but were not executed on this macOS host. ARM64 Windows/Linux archives remain
  pinned but unbuilt in this run.
- `pnpm typecheck`: passed after forcing regeneration of missing workspace outputs.
- `pnpm lint`: 0 errors, 76 warnings. Architecture: 0 violations.
- No installer release, signing/notarization or installed-app replacement performed.

Owners remain the Node REPL broker and per-session runtime; Electron Main only
opens system permission settings. Delivery kinds and workspace identity pass
through unchanged. Historical executors are reachable only from regression
fixtures, not the production entry point.
