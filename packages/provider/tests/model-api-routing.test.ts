import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import {
  ApiKeyAccessConfig,
  ProviderApiConfig,
  ProviderConfig,
} from "../src/config/provider-config.js";
import { ModelConfigRules } from "../src/config/model-config.js";
import {
  parsePersonalModelConfigRules,
  parseZCodeBuiltinModelConfigRules,
} from "../src/config/schema.js";
import { createRegistryProviderConfig, serializeRegistryProviderConfig } from "../src/resolver.js";

test("ZenMux per-model Responses defaults survive serialization", async () => {
  const builtins = JSON.parse(
    await readFile(new URL("../../../config/provider/zcode-builtin.json", import.meta.url), "utf8"),
  );
  const template = builtins.config.providerConfigRules.templateRules.find(
    (r: { templateId: string }) => r.templateId === "zenmux",
  );
  const api = new ProviderApiConfig(template.config.api);
  assert.equal(api.resolveModelApiType("x-ai/grok-4.7"), "openai-responses");
  assert.equal(api.resolveModelApiType("openai/gpt-6.3-astra"), "openai-responses");
  const builtInRules = parseZCodeBuiltinModelConfigRules(builtins.config.modelConfigRules);
  const levels = ["low", "medium", "high", "xhigh", "max"];
  const personalRules = parsePersonalModelConfigRules({
    manualProviderModelRules: [],
    providerModelRules: [
      {
        providerId: "zenmux",
        modelId: "openai/gpt-6.3-astra",
        config: { optionSpecs: { reasoningLevel: { values: levels, map: "{}" } } },
      },
    ],
  });
  const rules = ModelConfigRules.composeEffective(builtInRules, personalRules);
  for (const [apiType, field] of [
    ["openai-responses", '"reasoning"'],
    ["openai-chat-completions", '"reasoning_effort"'],
    ["anthropic-messages", '"output_config"'],
  ]) {
    const model = rules
      .resolve({
        providerId: "zenmux",
        templateId: "zenmux",
        modelId: "openai/gpt-6.3-astra",
        baseUrl: api.baseUrl,
        apiType,
      })
      .toJSON();
    assert.deepEqual(model.optionSpecs?.reasoningLevel?.values, levels);
    assert.ok(model.optionSpecs?.reasoningLevel?.map?.includes(field), apiType);
    assert.equal(model.properties?.contextWindow, 1_050_000);
    if (apiType === "openai-responses")
      assert.equal(model.properties?.inputFormat?.supportsAudio, true);
    assert.equal(model.optionSpecs?.maxOutputTokens?.max, 128_000);
  }
  assert.equal(api.resolveModelApiType("anthropic/claude-opus-5.5"), "openai-chat-completions");
  const config = new ProviderConfig({
    ...template.config,
    api,
    group: "standard-personal",
    access: new ApiKeyAccessConfig({ apiKey: "test" }),
  });
  const result = createRegistryProviderConfig(config);
  assert.equal(result.ok, true);
  if (!result.ok) throw new Error("invalid fixture");
  assert.deepEqual(
    serializeRegistryProviderConfig(result.config).api.modelApiTypes,
    api.modelApiTypes,
  );
});

test("personal override, inheritance and invalid protocol", () => {
  const base = new ProviderApiConfig({
    type: "openai-chat-completions",
    baseUrl: "https://example.com",
    modelApiTypes: { grok: "openai-responses", other: "anthropic-messages" },
  });
  assert.equal(
    base
      .overlay(new ProviderApiConfig({ modelApiTypes: { grok: null } }))
      .resolveModelApiType("grok"),
    "openai-chat-completions",
  );
  const edited = base.overlay(
    new ProviderApiConfig({ modelApiTypes: { grok: "anthropic-messages" } }),
  );
  assert.equal(edited.resolveModelApiType("grok"), "anthropic-messages");
  assert.equal(edited.resolveModelApiType("other"), "anthropic-messages");
  assert.equal(
    new ProviderApiConfig(edited.toJSON()).resolveModelApiType("grok"),
    "anthropic-messages",
  );
  assert.ok(
    new ProviderApiConfig({
      ...base.toJSON(),
      modelApiTypes: { grok: "invalid" as never },
    }).validateComplete().length,
  );
});
