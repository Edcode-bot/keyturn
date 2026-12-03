// Minimal expect() on top of node:assert, so tests run with Node's built-in runner (no native deps).
import assert from "node:assert/strict";
export const expect = (actual: unknown) => ({
  toBe: (expected: unknown) => assert.strictEqual(actual, expected),
  toEqual: (expected: unknown) => assert.deepStrictEqual(actual, expected),
  toContain: (item: unknown) => assert.ok((actual as unknown[]).includes(item), `expected to contain ${String(item)}`),
  not: {
    toBe: (expected: unknown) => assert.notStrictEqual(actual, expected),
    toEqual: (expected: unknown) => assert.notDeepStrictEqual(actual, expected),
  },
});
