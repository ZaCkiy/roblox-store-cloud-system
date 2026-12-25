# DC STORE Staging Environment

## Isolation guarantees

- Worker: `roblox-store-cloud-system-staging`
- D1: `roblox-store-db-staging` (`0b6b070c-a1ce-4631-beb5-4a4d54714d7e`)
- Environment variable: `APP_ENV=staging`
- Staging has no Cron triggers.
- Control Panel shows a visible `STAGING · TEST ONLY` badge when running in this environment.
- Discord interactions are rejected unless they originate from the configured staging test Guild ID.
- Production Worker and production D1 identifiers remain unchanged.
- Staging login uses a dedicated `staging-owner` identity. Production accounts are not accepted in staging, and the staging identity is not accepted in production.
- The staging database starts empty and is migrated independently. No production customer, order, payment, or admin data is copied.

## Deployment

Pushes to `staging/**` run `.github/workflows/deploy-staging.yml`. The workflow validates JavaScript and Admin HTML, applies migrations to the staging D1 binding, then deploys only the staging Worker.

Required repository Actions secrets:
- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

These are the existing Cloudflare deployment credentials. The workflow targets the explicitly named staging Worker and staging D1 binding only.

## Staging Admin login

- Username: `staging-owner`
- Password: provided to the project owner in the setup handoff. Rotate it before sharing staging access.

The Worker also requires an `ADMIN_SESSION_SECRET` secret. Generate a long random value and add it to the staging Worker only. Do not use the production session secret.

## Discord staging integration

Use a separate Discord Application/Bot and a separate test Guild. Never reuse the production bot token, application ID, public key, or production Guild ID.

Add these secrets to the staging Worker:
- `DISCORD_PUBLIC_KEY`
- `DISCORD_APPLICATION_ID`
- `DISCORD_BOT_TOKEN`

Configure this variable on the staging Worker:
- `DISCORD_GUILD_ID` (test server only)
- `ADMIN_DISCORD_IDS` (comma-separated test admin IDs)

Set the Discord Interactions Endpoint URL to the staging Worker endpoint `/discord/interactions` after the staging Worker is deployed. Invite only the staging bot to the test server. Configure test-only channels and roles in the staging Control Panel.

## Test boundary

All test orders, claims, payment proofs, ratings, and logs must remain in staging D1 and the test Discord Guild. Do not connect production channels, payment accounts, or production users.

## Production protection

- No production merge is performed by this workflow.
- No production D1 migration is run by this workflow.
- No production Worker deploy is run by this workflow.
- Production deploy remains restricted to the existing `main` workflow.
