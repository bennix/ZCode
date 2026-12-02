import assert from "node:assert/strict";
import { test } from "node:test";

test("Computer Use client forwards bound snapshot tokens through the bridge", async () => {
  const calls = [];
  const emitted = [];
  const symbol = Symbol.for("zcode.node-repl.computer-use-bridge");
  const globals = {
    [symbol]: {
      assertAvailable() {},
      async call(method, params) {
        calls.push({ method, params });
        return { content: [{ type: "text", text: JSON.stringify({ ok: true }) }] };
      },
    },
    nodeRepl: { emitStructuredResult: (result) => emitted.push(result) },
  };
  {
    const { setupComputerUseRuntime } = await import("../scripts/computer-use-client.mjs");
    const computerUse = setupComputerUseRuntime({ globals });
    const result = await computerUse.platformCall("click", {element_token: "s00000001:1"});
    assert.equal(calls[0].method, "platform.call");
    assert.deepEqual(calls[0].params, {name:"click",arguments:{element_token:"s00000001:1"}});
    assert.equal(result, emitted[0]);
    await computerUse.platformTools(["click"]);
    assert.deepEqual(calls[1].params, {names:["click"]});
    await computerUse.permissions();
    assert.equal(calls[2].method, "permissions.check");
    assert.equal(emitted.length, 3);
  }
});
