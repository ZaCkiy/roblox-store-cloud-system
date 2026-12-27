import test from "node:test";
import assert from "node:assert/strict";
import { normalizeComponentsV2, sendDiscordMessage } from "../src/studio.js";

test("normalizes a Components V2 array and applies required message flag", () => {
  const result = normalizeComponentsV2([{ type: 10, content: "Hello DC STORE" }]);
  assert.equal(result.flags, 32768);
  assert.deepEqual(result.allowed_mentions, { parse: [] });
  assert.deepEqual(result.components, [{ type: 10, content: "Hello DC STORE" }]);
});

test("normalizes escaped newline sequences in Text Display content for Discord rendering", () => {
  const result = normalizeComponentsV2({
    flags: 32768,
    components: [{ type: 10, content: "DC STORE\\nSelamat datang.\\n### HALO" }]
  });
  assert.equal(result.components[0].content, "DC STORE\nSelamat datang.\n### HALO");
});

test("accepts Media Gallery items with image URLs, alt text, and spoiler metadata", () => {
  const payload = normalizeComponentsV2({
    flags: 32768,
    components: [{
      type: 12,
      items: [
        { media: { url: "https://cdn.example.com/gallery.png" }, description: "Preview DC STORE", spoiler: true }
      ]
    }]
  });
  assert.equal(payload.components[0].items[0].media.url, "https://cdn.example.com/gallery.png");
  assert.equal(payload.components[0].items[0].description, "Preview DC STORE");
  assert.equal(payload.components[0].items[0].spoiler, true);
});

test("rejects Media Gallery items without a media URL", () => {
  assert.throws(() => normalizeComponentsV2({
    flags: 32768,
    components: [{ type: 12, items: [{ media: { url: "" } }] }]
  }), /URL atau hasil upload/);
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
  assert.throws(() => normalizeComponentsV2({ flags: 32768, components: [{ type: 17, components: [{ content: "missing type" }] }] }), /type angka|Container harus memiliki/i);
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
  const tooMany = { flags: 32768, components: [{ type: 1, components: [{ type: 25, groups: [{ components: Array.from({ length: 9 }, (_, i) => ({ type: 26, label: "Action " + i, custom_id: "action_" + i })) }] }] }] };
  assert.throws(() => normalizeComponentsV2(tooMany), /maksimal 8|1 sampai 8/i);
});

test("counts Collapsible and Overflow components correctly against the 40 component ceiling", () => {
  const components = Array.from({ length: 39 }, () => ({ type: 10, content: "x" }));
  components.push({ type: 1, components: [{ type: 25, groups: [{ components: [{ type: 26, label: "Action", custom_id: "action" }] }] }] });
  assert.throws(() => normalizeComponentsV2({ flags: 32768, components }), /40 component/i);
});

test("accepts the configured Discord guild ID and rejects malformed values", async () => {
  const { resolveDiscordGuildId } = await import("../src/studio.js");
  assert.equal(resolveDiscordGuildId({ DISCORD_GUILD_ID: "1584584332683644940" }), "1584584332683644940");
  assert.throws(() => resolveDiscordGuildId({ DISCORD_GUILD_ID: "" }), /DISCORD_GUILD_ID/i);
  assert.throws(() => resolveDiscordGuildId({ DISCORD_GUILD_ID: "not-a-snowflake" }), /DISCORD_GUILD_ID/i);
});


test("accepts BuildCompose nested layout including Collapsible in Container and Overflow accessory in Section", () => {
  const input = { flags: 32768, components: [
    { type: 17, components: [
      { type: 24, items: [{ label: "More", components: [{ type: 10, content: "Details" }] }] }
    ] },
    { type: 9, components: [{ type: 10, content: "Section title" }], accessory: {
      type: 25, groups: [{ label: "Actions", components: [{ type: 26, style: 1, label: "Open", custom_id: "open_action" }] }]
    } }
  ] };
  assert.deepEqual(normalizeComponentsV2(input).components, input.components);
});

test("rejects invalid Action Row mixtures, unsupported nesting, and invalid component placement", () => {
  assert.throws(() => normalizeComponentsV2({ flags: 32768, components: [{ type: 25, groups: [{ components: [{ type: 26, label: "Open", custom_id: "open" }] }] }] }), /tidak valid di dalam root/i);
  assert.throws(() => normalizeComponentsV2({ flags: 32768, components: [{ type: 1, components: [
    { type: 3, custom_id: "select", options: [{ label: "A", value: "a" }] },
    { type: 2, style: 1, label: "Button", custom_id: "button" }
  ] }] }), /Select Menu harus menjadi satu-satunya/i);
  assert.throws(() => normalizeComponentsV2({ flags: 32768, components: [{ type: 1, components: Array.from({ length: 6 }, (_, i) => ({ type: 2, style: 1, label: "B" + i, custom_id: "b" + i })) }] }), /1 sampai 5/i);
  assert.throws(() => normalizeComponentsV2({ flags: 32768, components: [{ type: 9, components: [{ type: 10, content: "Text" }], accessory: { type: 11, media: { url: "https://example.com/image.png" }, size: 5 } }] }), /Thumbnail size/i);
});

test("sends a new Components V2 message to the selected Discord channel", async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url, options };
    return new Response(JSON.stringify({ id: "123456789012345678", channel_id: "234567890123456789" }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const sent = await sendDiscordMessage({ DISCORD_BOT_TOKEN: "test-token" }, { channel_id: "234567890123456789", destination_type: "channel" }, { flags: 32768, components: [{ type: 10, content: "Hello" }] });
    assert.equal(captured.url, "https://discord.com/api/v10/channels/234567890123456789/messages");
    assert.equal(captured.options.method, "POST");
    assert.equal(JSON.parse(captured.options.body).flags, 32768);
    assert.equal(sent.id, "123456789012345678");
  } finally { globalThis.fetch = originalFetch; }
});

test("updates the existing Discord message in its original channel instead of posting a duplicate", async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url, options };
    return new Response(JSON.stringify({ id: "345678901234567890", channel_id: "234567890123456789" }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const updated = await sendDiscordMessage({ DISCORD_BOT_TOKEN: "test-token" }, { channel_id: "234567890123456789", message_id: "345678901234567890", destination_type: "channel" }, { flags: 32768, components: [{ type: 10, content: "Updated" }] });
    assert.equal(captured.url, "https://discord.com/api/v10/channels/234567890123456789/messages/345678901234567890");
    assert.equal(captured.options.method, "PATCH");
    assert.equal(updated.id, "345678901234567890");
  } finally { globalThis.fetch = originalFetch; }
});

test("does not treat a missing edit history ID as a new message", async () => {
  const source = (await import("node:fs/promises")).readFile;
  assert.equal(typeof source, "function");
  const studio = await source(new URL("../src/studio.js", import.meta.url), "utf8");
  assert.match(studio, /if \(requestedId && !old\) return json\(\{ error:/);
});

test("rejects link buttons with plain text or non-HTTP URL schemes before Discord API", () => {
  const make = url => ({ flags: 32768, components: [{ type: 1, components: [{ type: 2, style: 5, label: "Open", url }] }] });
  assert.throws(() => normalizeComponentsV2(make("mobile legends, mobile legends bang bang, dyrroth gameplay")), /URL lengkap|http:\/\/ atau https:\/\//i);
  assert.throws(() => normalizeComponentsV2(make("javascript:alert(1)")), /http:\/\/ atau https:\/\//i);
  assert.throws(() => normalizeComponentsV2(make("discord://channels/123")), /http:\/\/ atau https:\/\//i);
  assert.throws(() => normalizeComponentsV2(make("https://user:pass@example.com")), /kredensial/i);
});

test("accepts HTTP and HTTPS links and preserves URL query strings", () => {
  for (const url of ["https://example.com/path?q=robux&ref=dc", "http://example.com"]) {
    const result = normalizeComponentsV2({ flags: 32768, components: [{ type: 1, components: [{ type: 2, style: 5, label: "Open", url }] }] });
    assert.equal(result.components[0].components[0].url, url);
  }
});

test("validates link-style Menu Action Item URLs and action custom IDs", () => {
  assert.throws(() => normalizeComponentsV2({ flags: 32768, components: [{ type: 1, components: [{ type: 25, groups: [{ components: [{ type: 26, style: 3, label: "Open", url: "search keywords only" }] }] }] }] }), /URL lengkap|http:\/\/ atau https:\/\//i);
  assert.throws(() => normalizeComponentsV2({ flags: 32768, components: [{ type: 1, components: [{ type: 2, style: 1, label: "Action", custom_id: "x".repeat(101) }] }] }), /custom_id 1-100/i);
});

test("rejects invalid media URLs before Discord API", () => {
  assert.throws(() => normalizeComponentsV2({ flags: 32768, components: [{
    type: 9, components: [{ type: 10, content: "Image" }],
    accessory: { type: 11, media: { url: "upload image keyword" } }
  }] }), /Thumbnail URL.*URL lengkap|Thumbnail URL.*http/i);
  assert.throws(() => normalizeComponentsV2({ flags: 32768, components: [{ type: 12, items: [{ media: { url: "file:///tmp/image.png" } }] }] }), /Media Gallery URL.*http/i);
  assert.throws(() => normalizeComponentsV2({ flags: 32768, components: [{ type: 13, file: { url: "not a URL" } }] }), /File URL.*URL lengkap|File URL.*http/i);
});


test("Message Studio preview blocks unsafe and credential-bearing link URLs", async () => {
  const { readFile } = await import("node:fs/promises");
  const { runInNewContext } = await import("node:vm");
  const source = await readFile(new URL("../public/studio.js", import.meta.url), "utf8");
  const start = source.indexOf("const safePreviewHttpUrl=");
  const end = source.indexOf("const renderButton=", start);
  assert.ok(start >= 0 && end > start, "preview URL guard must exist before renderButton");
  const safePreviewHttpUrl = runInNewContext(source.slice(start, end) + " safePreviewHttpUrl", { URL });
  assert.equal(safePreviewHttpUrl("javascript:alert(1)"), null);
  assert.equal(safePreviewHttpUrl("data:text/html,<script>alert(1)</script>"), null);
  assert.equal(safePreviewHttpUrl("https://user:pass@example.com"), null);
  assert.equal(safePreviewHttpUrl("https://example.com/path?q=robux&ref=dc"), "https://example.com/path?q=robux&ref=dc");
  assert.ok(source.includes("if(style===5&&previewUrl)"));
  assert.ok(source.includes('title="URL tidak valid, gunakan http:// atau https://"'));
});
