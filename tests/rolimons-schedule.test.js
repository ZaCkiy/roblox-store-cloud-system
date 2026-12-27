import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("weekly inventory sync and listing are the only scheduled automation", async () => {
  const [config, worker] = await Promise.all([
    readFile(new URL("../wrangler.toml", import.meta.url), "utf8"),
    readFile(new URL("../src/index.js", import.meta.url), "utf8")
  ]);
  assert.match(config, /crons\s*=\s*\["0 17 \* \* 1"\]/);
  assert.doesNotMatch(config, /\*\/5 \* \* \* \*/);

  const scheduled = worker.slice(worker.indexOf("async scheduled("));
  assert.match(scheduled, /event\.cron!=="0 17 \* \* 1"/);
  assert.match(scheduled, /await syncRobloxInventory\(env,\{force:true\}\)/);
  assert.match(scheduled, /await publishLimitedListing\(env\)/);
  assert.match(scheduled, /if\(sync\?\.cached\)/);
  assert.doesNotMatch(scheduled, /15\s*\*\s*60\s*\*\s*1000|buildDashboardEmbed|upsertDashboard|isLimitedListingStale/);
});

test("control panel does not poll inventory automatically", async () => {
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /inventoryRefreshTimer|30000/);
  assert.doesNotMatch(html, /Inventory disinkronkan otomatis setiap 15 menit/);
  assert.match(html, /Auto Sync Inventory dan Scheduled Listing berjalan setiap 7 hari/);
  assert.match(html, /onclick="updateRolimonsNow\(\)"/);
});

test("manual inventory sync and manual listing endpoints remain available", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(worker, /url\.pathname === "\/api\/limited-listing\/publish"/);
  assert.match(worker, /url\.pathname === "\/api\/limited-inventory\/sync"/);
  assert.match(worker, /syncRobloxInventory\(env,\{force:true\}\)/);
});


test("Discord listing identifies inventory data as a snapshot", async () => {
  const listing = await readFile(new URL("../src/rolimons.js", import.meta.url), "utf8");
  assert.match(listing, /\*\*Last Updated: " \+ formatted \+ " \(Snapshot\)\*\*/);
  assert.doesNotMatch(listing, /\(Realtime\)/);
});
