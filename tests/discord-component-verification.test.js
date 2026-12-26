import test from "node:test";
import assert from "node:assert/strict";
import { extractDiscordComponentText } from "../src/rolimons.js";

test("extracts names and stock text from nested Discord Components V2", () => {
  const text = extractDiscordComponentText([
    { type: 10, content: "Inventory" },
    { type: 17, components: [
      { type: 10, content: "LIMITED INVENTORY 1" },
      { type: 9, components: [{ type: 10, content: "Hat | Stok: 2" }] }
    ] }
  ]);
  assert.match(text, /Inventory/);
  assert.match(text, /Hat \| Stok: 2/);
});
