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

test("accepts BuildCompose Collapsible item wrappers and validates their nested components", () => {
  const input = { flags: 32768, components: [{ type: 24, items: [
    { label: "Added", description: "New features", expanded: true, components: [{ type: 10, content: "Feature A" }] },
    { label: "Fixed", components: [{ type: 14, divider: true }] }
  ] }] };
  assert.deepEqual(normalizeComponentsV2(input).components, input.components);
  assert.throws(() => normalizeComponentsV2({ flags: 32768, components: [{ type: 24, items: [{ label: "Empty", components: [] }] }] }), /child components/i);
});

test("accepts BuildCompose Overflow Menu groups using components and counts menu action items", () => {
  const input = { flags: 32768, components: [{ type: 1, components: [{ type: 25, groups: [
    { label: "Moderation", components: [{ type: 26, style: 1, label: "Warn", custom_id: "warn" }] },
    { components: [{ type: 26, style: 2, label: "Ban", custom_id: "ban" }] }
  ] }] }] };
  assert.deepEqual(normalizeComponentsV2(input).components, input.components);
  const tooMany = { flags: 32768, components: [{ type: 25, groups: [{ components: Array.from({ length: 9 }, (_, i) => ({ type: 26, label: "Action " + i, custom_id: "action_" + i })) }] }] };
  assert.throws(() => normalizeComponentsV2(tooMany), /maksimal 8/i);
});

test("counts Collapsible and Overflow components correctly against the 40 component ceiling", () => {
  const components = Array.from({ length: 39 }, () => ({ type: 10, content: "x" }));
  components.push({ type: 25, groups: [{ components: [{ type: 26, label: "Action", custom_id: "action" }] }] });
  assert.throws(() => normalizeComponentsV2({ flags: 32768, components }), /40 component/i);
});

test("accepts the configured Discord guild ID and rejects malformed values", async () => {
  const { resolveDiscordGuildId } = await import("../src/studio.js");
  assert.equal(resolveDiscordGuildId({ DISCORD_GUILD_ID: "1584584332683644940" }), "1584584332683644940");
  assert.throws(() => resolveDiscordGuildId({ DISCORD_GUILD_ID: "" }), /DISCORD_GUILD_ID/i);
  assert.throws(() => resolveDiscordGuildId({ DISCORD_GUILD_ID: "not-a-snowflake" }), /DISCORD_GUILD_ID/i);
});
