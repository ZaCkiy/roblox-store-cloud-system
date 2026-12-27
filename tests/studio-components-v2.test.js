import test from "node:test";
import assert from "node:assert/strict";
import { normalizeComponentsV2 } from "../src/studio.js";

test("normalizes a Components V2 array and applies required message flag", () => {
  const result = normalizeComponentsV2([{ type: 10, content: "Hello DC STORE" }]);
  assert.equal(result.flags, 32768);
  assert.deepEqual(result.allowed_mentions, { parse: [] });
  assert.deepEqual(result.components, [{ type: 10, content: "Hello DC STORE" }]);
});

test("preserves imported payload properties and nested component tree", () => {
  const input = {
    flags: 32768,
    components: [{ type: 17, accent_color: 5793266, components: [
      { type: 10, content: "Header" },
      { type: 14, divider: true, spacing: 1 },
      { type: 1, components: [{ type: 2, style: 5, label: "Open", url: "https://example.com" }] }
    ] }]
  };
  assert.deepEqual(normalizeComponentsV2(input), { ...input, allowed_mentions: { parse: [] } });
});

test("rejects legacy content and embeds in Components V2 payload", () => {
  assert.throws(() => normalizeComponentsV2({ flags: 32768, content: "legacy", components: [{ type: 10, content: "x" }] }), /cannot be combined|tidak dapat (digabung|dicampur)/i);
  assert.throws(() => normalizeComponentsV2({ flags: 32768, embeds: [], components: [{ type: 10, content: "x" }] }), /cannot be combined|tidak dapat (digabung|dicampur)/i);
});

test("requires components and Components V2 message flag", () => {
  assert.throws(() => normalizeComponentsV2({ flags: 32768, components: [] }), /array components yang tidak kosong/i);
  assert.throws(() => normalizeComponentsV2({ flags: 0, components: [{ type: 10, content: "x" }] }), /flag/i);
});

test("enforces the 40 component and 4000 combined Text Display character limits", () => {
  assert.throws(() => normalizeComponentsV2({ flags: 32768, components: Array.from({ length: 41 }, () => ({ type: 10, content: "x" })) }), /40 component/i);
  assert.throws(() => normalizeComponentsV2({ flags: 32768, components: [{ type: 10, content: "x".repeat(4001) }] }), /4.000 karakter/i);
});

test("validates nested components and counts their text", () => {
  assert.throws(() => normalizeComponentsV2({ flags: 32768, components: [{ type: 17, components: [{ type: 10, content: "x".repeat(4001) }] }] }), /4.000 karakter/i);
  assert.throws(() => normalizeComponentsV2({ flags: 32768, components: [{ type: 17, components: [{ content: "missing type" }] }] }), /type angka/i);
});
