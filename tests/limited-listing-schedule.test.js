import test from "node:test";
import assert from "node:assert/strict";
import { isLimitedListingStale } from "../src/rolimons.js";

test("scheduled publisher detects when Discord listing is behind the latest inventory", () => {
  assert.equal(isLimitedListingStale("2026-12-27T01:00:00.000Z", "2026-12-27T00:59:00.000Z"), true);
  assert.equal(isLimitedListingStale("2026-12-27T01:00:00.000Z", "2026-12-27T01:00:00.000Z"), false);
  assert.equal(isLimitedListingStale("", ""), false);
  assert.equal(isLimitedListingStale("2026-12-27T01:00:00.000Z", ""), true);
});
