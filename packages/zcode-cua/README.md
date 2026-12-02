# ZenCode Computer Use runtime

The production runtime uses trycua/cua Driver 0.71.1 over private MCP stdio on macOS, Windows and Linux. ZenCode owns session identity, enabled-plugin admission, serialized calls, cancellation and cleanup. Only desktop tools are exposed. Native snapshot tokens and capture provenance are enforced by Driver.

See `specs/cua-driver-migration.md` for the current contract. The earlier native backend specs and fixtures are historical regression material, not production backends.

License: Apache-2.0 for this adapter; MIT for the bundled Cua Driver executable.
