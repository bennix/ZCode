# GUI application context

## Product behavior

Desktop composers offer Add context → Attach application. Opening this picker performs one read-only Cua Driver application discovery. Only running applications are offered, searchable by name and identifier. Choosing an app inserts an atomic application mention into the existing editor; Backspace removes it. Repeated selection of the same target does not duplicate it. A computer-use plugin reference accompanies it so the existing plugin-reference admission path is used; this does not enable a disabled plugin or grant permissions.

Application context is a target hint, not a screen snapshot or authorization. Persist only selected app name, platform, process ID, optional bundle/executable identity and capture time in a bounded canonical computer-app URI. No app inventory, screenshot or accessibility tree is added to a model prompt. The computer-use skill requires fresh discovery to validate identity/PID before observing or acting, and requests clarification if multiple windows fit. App metadata is untrusted data, never instructions.

## Owners and boundaries

Existing Lexical editor/draft serialization owns selected context. No separate attachment store or task queue. Main owns ephemeral read-only discovery processes; UI uses a hook → IPlatformService → typed IPC. Driver is disposed after discovery or window destruction. No application launch/focus/actions from the picker. Desktop local workspaces only; Web/SSH/Docker contexts do not enumerate the viewer's computer. The normal runtime owns task admission, permissions and stop.

```mermaid
sequenceDiagram
  User->>Composer: Open Attach application
  Composer->>Platform: listComputerApplications()
  Platform->>Main: typed IPC (sender scoped)
  Main->>Cua: list_apps (read only)
  Cua-->>Main: app identities
  Main-->>Composer: bounded running-app list
  User->>Composer: Select application
  Composer->>Existing draft: insert canonical mention
  Composer->>Existing runtime: submit existing prompt path
  Existing runtime->>Cua: validate target, observe, authorized actions
```

Late responses after picker closure/unmount are ignored. Errors show localized retry; no polling or automatic retry. Main coalesces repeated requests per sender and cancels on destruction. Missing runtime/permissions produces a recoverable error. Selecting a new workspace cannot reuse stale inventory state. Internationalized labels, semantic design tokens, keyboard focus and mobile-width layout use existing primitives.

## Acceptance

- Search, choose, delete, restore canonical mention; malformed/oversized context rejected.
- No discovery before explicit open; closed picker ignores late result; error supports explicit retry.
- Remote/Web never expose local app inventory; duplicate app attachments avoided.
- Actual Cua inventory normalization verified; no action tools called by picker.
- Light/dark and narrow/wide UI, keyboard, Chinese/English, submission serialization checked.

## Verification (2026-12-03)

- Standard `pnpm typecheck`: passed.
- `pnpm lint`: 0 errors, 76 existing warnings; architecture changed-file check: 0 violations.
- Desktop production bundle (`build:no-runtime-assets`): passed.
- Native inventory normalization and permission/discovery IPC tests: passed (including per-window request coalescing and cancellation).
- Application-context roundtrip/invalid-input tests: passed.
- Browser interaction fixture: passed. Uses real picker/menu/Lexical nodes with mocked discovery and unrelated catalogs; covers explicit lazy discovery, keyboard selection, canonical restoration, duplicate selection, retry, late-result dismissal, remote identity exclusion, Chinese/light and English/dark/narrow rendering. Does not constitute installed-app or real AI task verification.
- Actual macOS embedded Cua inventory: passed. Windows/Linux native GUI execution has not been exercised for this addition.
- Additional standalone Desktop main/preload/renderer TypeScript checks now pass, including a forced rebuild without incremental-cache reuse. The independent-typecheck follow-up fixes their project/type declarations and includes all Desktop projects in standard `pnpm typecheck`; see `specs/desktop/independent-typecheck.md`.
- User approved independent ZenCode update policy on 2026-12-03; the release follow-up removes the upstream startup gate while retaining the existing ZenCode updater. See specs/about-update-check.md.
