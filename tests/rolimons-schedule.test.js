import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("weekly Rolimons inventory trigger matches the deployed Wrangler cron", async () => {
  const [config, worker] = await Promise.all([
    readFile(new URL("../wrangler.toml", import.meta.url), "utf8"),
    readFile(new URL("../src/index.js", import.meta.url), "utf8")
  ]);
  assert.match(config, /crons\s*=\s*\[[^\]]*"0 17 \* \* 1"/);
  assert.match(worker, /event\.cron\s*===\s*"0 17 \* \* 1"/);
  assert.doesNotMatch(worker, /event\.cron\s*===\s*"0 17 \* \* 0"/);
});
