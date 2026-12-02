import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

export async function fixtureWindow(call, pid) {
  let lastResult;
  for (let attempt = 0; attempt < 40; attempt++) {
    const result = await call("list_windows", { pid });
    lastResult = result;
    const data = result.structuredContent;
    const windows = Array.isArray(data) ? data : data?.windows;
    const window = windows?.find((item) => item.pid === pid && Number.isInteger(item.window_id));
    if (window) return { pid, window_id: window.window_id };
    await delay(100);
  }
  throw new Error(`Cua Driver did not discover fixture pid=${pid}: ${JSON.stringify(lastResult).slice(0, 6000)}`);
}
export function fixtureElement(result, label) {
  const data = result.structuredContent;
  const element = data?.elements?.find((item) => item.label === label);
  assert.ok(element?.element_token, `Missing fixture element: ${label}`);
  return element.element_token;
}
