# Roblox Limited Inventory Provider

## Data flow

The Control Panel reads inventory from Roblox's collectibles endpoint:

`GET https://inventory.roblox.com/v1/users/{userId}/assets/collectibles?limit=100&sortOrder=Asc`

The Worker follows every `nextPageCursor` until pagination is complete, groups individual copies by `assetId`, and stores the grouped stock in D1 `limited_inventory_items`.

- `name`: Roblox item name.
- `stock`: count of distinct returned copies for the asset ID.
- `rap`: Roblox `recentAveragePrice`, when present.
- `value`: preserved from an existing catalog row if present. This endpoint does not provide Rolimons Value.
- `thumbnail_url`: enriched from Roblox Thumbnails API when available.
- `price_idr` and `collection_name`: preserved from the existing Control Panel configuration.

## Authentication

Set a Cloudflare Worker Secret named `ROBLOX_OPEN_CLOUD_API_KEY`.

Create the key in Roblox Creator Dashboard with Inventory API access and read permission. The Worker sends it using the `x-api-key` request header. Do not use a Roblox password or `.ROBLOSECURITY` cookie.

Unauthenticated access is transitional. Roblox announced that unauthenticated requests to the collectibles endpoint will stop returning player data on January 15, 2027. Configure the API key before that date.

## Safe update rules

- No D1 write happens until every inventory page has been fetched and validated.
- The upsert and stale-stock zeroing are committed in one D1 batch.
- Empty inventory, malformed data, repeated cursors, page-cap overflow, 401/403, 429, and network errors do not clear existing stock.
- 429 responses use exponential backoff and honor `Retry-After`.
- Manual Update Now bypasses the weekly schedule but still respects the short request cooldown and an active Roblox retry window.
- The five-minute cron retries an inventory sync while the last sync status is not successful. The weekly cron refreshes inventory and republishes the configured Discord listing.

## Coverage

This endpoint returns collectible asset instances. It does not represent every Roblox Limited-related bundle or Dynamic Head. RAP can be missing for individual assets. Rolimons Value is unavailable unless an older cached value exists.

## Validation

Run `npm test` and validate the Admin HTML inline scripts before deployment. After deploying, use Control Panel > Produk > Update Now and verify the item count, copy count, page count, Last Updated timestamp, and latest D1 sync log.
