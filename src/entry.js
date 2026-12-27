// Mencatat tanggal pembuatan riwayat tanpa mengubah studio.js.
import app from "./studio.js";
const table = env => env.DB.prepare("CREATE TABLE IF NOT EXISTS studio_meta(id TEXT PRIMARY KEY,created_at INTEGER NOT NULL)").run();
export default {
  async fetch(request, env, ctx) {
    const res = await app.fetch(request, env, ctx);
    if (new URL(request.url).pathname !== "/api/studio" || !res.ok) return res;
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
