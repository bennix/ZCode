# Desktop independent TypeScript checks

## Contract

Main, preload and renderer must each pass their existing TypeScript project checks, and be included in the repository's standard typecheck command. Existing strictness and indexed-access checks remain enabled. Production output continues to be owned by tsup/Vite; type checking must not write competing JavaScript into production output or source directories.

Main includes its actual shared/scheduler protocol dependencies and the DOM types needed for functions evaluated inside browser pages. Renderer loads the existing client global bridge and Vite asset declarations. Cross-package types use their owning package's public exports; do not duplicate platform contracts or revive removed remote transports.

Fix stale type annotations, discriminant narrowing, buffer ownership and optional-value handling without changing state owners, admission, permissions, network filtering or delivery ordering. Browser union exhaustiveness must match existing runtime behavior; asynchronous closures keep the validated local reference. Any newly discovered behavioral defect is separately documented and covered by regression tests.

## Acceptance

- Main/preload/renderer build-mode typechecks pass independently and as part of pnpm typecheck.
- No compiler-option weakening, broad casts to any, or error suppression.
- Lint, architecture and production desktop bundle pass.
- Relevant browser, file/network, IPC and lifecycle tests run for changed behavior.

## Runtime boundaries covered by regression tests

BrowserGuestManager remains the owner of tab lifecycle and guest bindings. After asynchronous viewport/restore work it rechecks the live tab: closed tabs cannot produce actionable summaries, and replaced guests cannot persist stale restoration. Main's TaskRealtimeBus uses the passthrough transport validator's actual output type; it merges/splits only string chunks and forwards other envelopes without interpreting their business state.

```mermaid
sequenceDiagram
  participant Caller
  participant Manager as BrowserGuestManager (tab owner)
  participant Guest
  Caller->>Manager: Request summary / restore guest
  Manager->>Guest: Await viewport / restoration
  Note over Manager: Close or rebind may occur while waiting
  Guest-->>Manager: Result
  Manager->>Manager: Recheck lifecycle and guest identity
  Manager-->>Caller: Valid result or reject stale target
```

PDF IPC returns an owned ArrayBuffer containing exactly the selected bytes. Save-file validation and private-network download blocking stay enabled. The Electron fetch adapter converts URL objects to strings while retaining Request objects and options. Update manifest normalization validates file URLs/checksums, retains legacy path/sha2 compatibility and keeps release-channel metadata; it does not change the minimum-version gate. Off-peak claim results expose the model selection already validated during transactional admission; historical rows without a selection remain unclaimed.

## Verification (2026-12-03)

- Standard `pnpm typecheck`: passed with all Desktop projects included.
- Independent main/preload/renderer `tsc -b --force`: passed.
- `pnpm lint`: 0 errors, 76 existing warnings.
- Changed-file architecture check: 0 violations.
- Desktop `build:no-runtime-assets`: passed.
- 14 tests passed: seven new runtime regressions, two native Cua checks, four About/update checks and one code-workbench import check.
- This validates types, isolated runtime boundaries and bundling; it is not a cross-platform installed-app test or a new release.
