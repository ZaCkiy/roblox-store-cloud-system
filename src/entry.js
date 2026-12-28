// Menutup API panel web yang sudah dihapus dan mencatat tanggal pembuatan riwayat.
// Bot Discord (/discord/interactions) dan cron tidak lewat daftar ini.
import app from "./studio.js";
const REMOVED = ["settings", "fields", "services", "discount-codes", "admins", "permissions", "ui-config", "payment-methods", "templates", "commands", "dashboard", "transactions", "tickets", "storefront", "members"];
const table = env => env.DB.prepare("CREATE TABLE IF NOT EXISTS studio_meta(id TEXT PRIMARY KEY,created_at INTEGER NOT NULL)").run();
export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    const [, root, name] = pathname.toLowerCase().split("/");
    if (root === "api" && REMOVED.includes(name)) return Response.json({ error: "Fitur ini sudah dihapus dari Control Panel." }, { status: 410 });
    const res = await app.fetch(request, env, ctx);
    if (pathname !== "/api/studio" || !res.ok) return res;
    try {
      const data = await res.clone().json();
      await table(env);
      if (request.method === "POST" && data.id && data.action !== "updated")
        await env.DB.prepare("INSERT OR IGNORE INTO studio_meta VALUES(?,?)").bind(data.id, Date.now()).run();
      if (request.method !== "GET") return res;
      const { results } = await env.DB.prepare("SELECT id,created_at FROM studio_meta").all();
      const made = new Map(results.map(r => [r.id, r.created_at]));
      return Response.json({ ...data, messages: data.messages.map(m => ({ ...m, created_at: made.get(m.id) || null })) });
    } catch (error) {
      console.warn("studio_meta:", error.message);
      return res;
    }
  },
  scheduled: (event, env, ctx) => app.scheduled(event, env, ctx)
};
