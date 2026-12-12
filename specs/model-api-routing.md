# Per-model API routing

Provider config owns `api.modelApiTypes`, an optional map from exact model ID to API type.
A null entry explicitly inherits the provider-wide type. Personal maps overlay template maps
per entry. Unspecified models use the provider type. ZenMux's built-in Grok 4.7 entry uses
Responses because its file input is rejected on Chat Completions. Other models are unchanged.
Settings exposes the map next to the existing connection protocol selector and uses the same
serialized draft/save command. No credentials or second persistence store are introduced.
The built-in model `typesafe/jev-1.14` is System One. Its settings connectivity probe uses
`POST /api/v1/systemone` and does not call `/chat/completions`. Other models keep their
existing probe. This is an exact model-id route, not a retry after a chat error.

```mermaid
sequenceDiagram
  Settings->>Provider config: save model protocol override
  Provider config->>Registry: resolve personal over template
  Registry->>Model adapter: bind model and resolved API protocol
  Model adapter->>Endpoint: serialize using matching SDK
```

Protocol changes affect subsequent bindings; already running requests retain their snapshot.
Both desktop and remote clients use the same persisted provider configuration. Invalid enum
values fail schema validation. No automatic network retry or protocol guessing after errors.
Acceptance: Grok PDF produces /responses input_file; other ZenMux models retain Chat;
explicit model selection survives serialization; null inherits provider default; settings save
failure remains visible via existing feedback. UI scenario: choose a model protocol, reopen
Settings, verify selection and issue an attachment request through the selected endpoint.


## ZenMux GPT-6.3 Astra

The builtin ZenMux template advertises the registry context (1,050,000) and
generation cap (128,000). It defaults this exact model to Responses, with distinct
wire mappings for Responses, Chat Completions, and Messages. Expose the live-confirmed low, medium, high, xhigh and max levels. Existing explicit
manual overrides keep their normal precedence. For an old recommended ZenMux rule
with the exact legacy five-level list and empty map, keep the levels and inherit
the protocol map when one exists. This leaves explicit no-reasoning presets intact. Connections use the same resolved model and prefer low when
available; the Astra probe allows 256 total output tokens for minimal reasoning.
Preserve the fixed probe messages and System One special path. An output-limit
finish proves transport connectivity. API rejection and an unfinished stream still
fail the test through the existing error path.
