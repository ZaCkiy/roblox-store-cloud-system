const encoder = new TextEncoder();
const decoder = new TextDecoder();
const secureKeys = new Set([
  "DISCORD_APPLICATION_ID",
  "DISCORD_PUBLIC_KEY",
  "DISCORD_GUILD_ID",
  "DISCORD_BOT_TOKEN",
  "DISCORD_OAUTH_CLIENT_SECRET",
  "DISCORD_OAUTH_REDIRECT_URI"
]);

const base64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const fromBase64 = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));

async function encryptionKey(env) {
  if (!env.ADMIN_SESSION_SECRET) throw new Error("ADMIN_SESSION_SECRET wajib tersedia untuk enkripsi konfigurasi.");
  const material = await crypto.subtle.importKey("raw", encoder.encode(env.ADMIN_SESSION_SECRET), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: encoder.encode("dc-store-account-config-v2"), info: encoder.encode("discord-credentials") },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function encryptValue(env, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await encryptionKey(env);
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(String(value)));
  return base64url(iv) + "." + base64url(encrypted);
}

async function decryptValue(env, value) {
  if (!value) return "";
  const [ivPart, dataPart] = String(value).split(".");
  if (!ivPart || !dataPart) return "";
  const key = await encryptionKey(env);
  const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(ivPart.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - ivPart.length % 4) % 4)) }, key,
    fromBase64(dataPart.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - dataPart.length % 4) % 4)));
  return decoder.decode(clear);
}

async function readSecureSettings(env) {
  const rows = await env.DB.prepare("SELECT setting_key, encrypted_value FROM account_secure_settings").all();
  const values = {};
  for (const row of rows.results || []) {
    if (!secureKeys.has(row.setting_key)) continue;
    try { values[row.setting_key] = await decryptValue(env, row.encrypted_value); }
    catch (error) { console.error("Account config decrypt failed:", row.setting_key, error?.name); }
  }
  return values;
}

export async function applyAccountRuntimeConfig(env) {
  const stored = await readSecureSettings(env).catch(error => {
    console.warn("Account configuration fallback to Worker bindings:", error?.message);
    return {};
  });
  const runtime = Object.create(env);
  for (const key of secureKeys) {
    if (stored[key]) Object.defineProperty(runtime, key, { value: stored[key], enumerable: true, configurable: true });
  }
  return runtime;
}

function cookieHeader(value, maxAge = 43200) {
  return `rscs_session=${encodeURIComponent(value)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
}

async function sessionCookie(payload, env) {
  const encoded = base64url(encoder.encode(JSON.stringify(payload)));
  const { signSession } = await import("./security.js");
  return cookieHeader(encoded + "." + await signSession(encoded, env.ADMIN_SESSION_SECRET));
}

function redirect(url, status = 302, headers = {}) {
  return new Response(null, { status, headers: { Location: url, ...headers } });
}

async function sha256(value) {
  return crypto.subtle.digest("SHA-256", encoder.encode(value));
}

function cookieSafeText(value, max = 80) {
  return String(value || "").replace(/[\r\n\u0000-\u001f]/g, "").slice(0, max);
}

export async function handleAccountAuth(request, env) {
  const url = new URL(request.url);
  if (url.pathname === "/auth/discord" && request.method === "GET") {
    if (!env.DISCORD_APPLICATION_ID || !env.DISCORD_OAUTH_CLIENT_SECRET) {
      return redirect("/?account_error=oauth_not_configured");
    }
    const redirectUri = env.DISCORD_OAUTH_REDIRECT_URI || new URL("/auth/discord/callback", url.origin).toString();
    const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
    const challenge = base64url(await sha256(verifier));
    const expires = Math.floor(Date.now() / 1000) + 600;
    await env.DB.prepare("INSERT INTO account_oauth_states(state,code_verifier,expires_at) VALUES(?,?,?)")
      .bind(state, verifier, expires).run();
    const params = new URLSearchParams({
      client_id: env.DISCORD_APPLICATION_ID,
      response_type: "code",
      redirect_uri: redirectUri,
      scope: "identify",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256"
    });
    return redirect("https://discord.com/oauth2/authorize?" + params.toString());
  }

  if (url.pathname === "/auth/discord/callback" && request.method === "GET") {
    const code = url.searchParams.get("code") || "";
    const state = url.searchParams.get("state") || "";
    if (!code || !state || code.length > 2048 || state.length > 128) return redirect("/?account_error=oauth_invalid");
    const pending = await env.DB.prepare("SELECT code_verifier,expires_at FROM account_oauth_states WHERE state=?").bind(state).first();
    await env.DB.prepare("DELETE FROM account_oauth_states WHERE state=?").bind(state).run();
    if (!pending || Number(pending.expires_at) < Math.floor(Date.now() / 1000)) return redirect("/?account_error=oauth_expired");
    const redirectUri = env.DISCORD_OAUTH_REDIRECT_URI || new URL("/auth/discord/callback", url.origin).toString();
    try {
      const form = new URLSearchParams({
        client_id: env.DISCORD_APPLICATION_ID,
        client_secret: env.DISCORD_OAUTH_CLIENT_SECRET,
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        code_verifier: pending.code_verifier
      });
      const tokenResponse = await fetch("https://discord.com/api/v10/oauth2/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form
      });
      const tokenData = await tokenResponse.json().catch(() => ({}));
      if (!tokenResponse.ok || !tokenData.access_token) {
        console.error("Discord OAuth token exchange failed:", tokenResponse.status, tokenData.error || "unknown");
        return redirect("/?account_error=oauth_exchange");
      }
      const userResponse = await fetch("https://discord.com/api/v10/users/@me", {
        headers: { Authorization: "Bearer " + tokenData.access_token }
      });
      const user = await userResponse.json().catch(() => ({}));
      if (!userResponse.ok || !/^\d{15,22}$/.test(String(user.id || ""))) return redirect("/?account_error=oauth_profile");
      const owner = await env.DB.prepare("SELECT value FROM settings WHERE key='owner_discord_id'").first();
      const assigned = await env.DB.prepare("SELECT role,active FROM account_users WHERE discord_id=?").bind(String(user.id)).first();
      const legacyAdmin = await env.DB.prepare("SELECT discord_id FROM store_admins WHERE discord_id=?").bind(String(user.id)).first();
      let role = "";
      if (String(owner?.value || "") === String(user.id)) role = "owner";
      else if (assigned?.active && ["admin", "staff"].includes(assigned.role)) role = assigned.role;
      else if (legacyAdmin) role = "admin";
      if (!role) return redirect("/?account_error=unauthorized");
      const username = cookieSafeText(user.global_name || user.username || "Discord User", 80);
      const avatar = user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128` : "";
      await env.DB.prepare(
        "INSERT INTO account_users(discord_id,username,role,active,last_login_at,updated_at) VALUES(?,?,?,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) ON CONFLICT(discord_id) DO UPDATE SET username=excluded.username,role=excluded.role,active=1,last_login_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP"
      ).bind(String(user.id), username, role).run();
      await env.DB.prepare("INSERT INTO account_audit_logs(actor_discord_id,event_type,detail) VALUES(?,?,?)")
        .bind(String(user.id), "oauth_login", JSON.stringify({ username, role })).run();
      const cookie = await sessionCookie({
        username,
        role,
        discord_id: String(user.id),
        discord_username: cookieSafeText(user.username, 80),
        avatar,
        auth_method: "discord",
        exp: Math.floor(Date.now() / 1000) + 43200
      }, env);
      return redirect("/?account=connected", 302, { "Set-Cookie": cookie });
    } catch (error) {
      console.error("Discord OAuth callback failed:", error?.message);
      return redirect("/?account_error=oauth_callback");
    }
  }
  return null;
}

export async function handleAccountApi(request, env, url, session) {
  if (url.pathname === "/api/account/me" && request.method === "GET") {
    return Response.json({
      ok: true,
      account: {
        username: session.username || "Admin",
        role: session.role,
        discordId: session.discord_id || "",
        discordUsername: session.discord_username || "",
        avatar: session.avatar || "",
        authMethod: session.auth_method || "password"
      }
    });
  }

  if (url.pathname === "/api/account/config" && request.method === "GET") {
    const [owner, stored] = await Promise.all([
      env.DB.prepare("SELECT value FROM settings WHERE key='owner_discord_id'").first(),
      readSecureSettings(env)
    ]);
    return Response.json({
      ok: true,
      config: {
        applicationId: stored.DISCORD_APPLICATION_ID || env.DISCORD_APPLICATION_ID || "",
        guildId: stored.DISCORD_GUILD_ID || env.DISCORD_GUILD_ID || "",
        publicKey: stored.DISCORD_PUBLIC_KEY || env.DISCORD_PUBLIC_KEY || "",
        redirectUri: stored.DISCORD_OAUTH_REDIRECT_URI || env.DISCORD_OAUTH_REDIRECT_URI || new URL("/auth/discord/callback", url.origin).toString(),
        botTokenConfigured: Boolean(stored.DISCORD_BOT_TOKEN || env.DISCORD_BOT_TOKEN),
        oauthSecretConfigured: Boolean(stored.DISCORD_OAUTH_CLIENT_SECRET || env.DISCORD_OAUTH_CLIENT_SECRET),
        ownerDiscordId: owner?.value || ""
      }
    });
  }

  if (url.pathname === "/api/account/config" && request.method === "POST") {
    if (session.role !== "owner") return Response.json({ error: "Hanya Owner yang dapat mengubah konfigurasi inti." }, { status: 403 });
    if (!env.ADMIN_SESSION_SECRET) return Response.json({ error: "ADMIN_SESSION_SECRET belum tersedia untuk enkripsi." }, { status: 503 });
    const body = await request.json().catch(() => ({}));
    const values = {
      DISCORD_APPLICATION_ID: String(body.applicationId || "").trim(),
      DISCORD_GUILD_ID: String(body.guildId || "").trim(),
      DISCORD_PUBLIC_KEY: String(body.publicKey || "").trim(),
      DISCORD_BOT_TOKEN: String(body.botToken || "").trim(),
      DISCORD_OAUTH_CLIENT_SECRET: String(body.oauthClientSecret || "").trim(),
      DISCORD_OAUTH_REDIRECT_URI: String(body.redirectUri || "").trim()
    };
    if (values.DISCORD_APPLICATION_ID && !/^\d{15,22}$/.test(values.DISCORD_APPLICATION_ID)) return Response.json({ error: "Discord Application ID harus 15-22 digit." }, { status: 400 });
    if (values.DISCORD_GUILD_ID && !/^\d{15,22}$/.test(values.DISCORD_GUILD_ID)) return Response.json({ error: "Discord Guild ID harus 15-22 digit." }, { status: 400 });
    if (values.DISCORD_PUBLIC_KEY && !/^[a-f0-9]{64}$/i.test(values.DISCORD_PUBLIC_KEY)) return Response.json({ error: "Discord Public Key harus 64 karakter hexadecimal." }, { status: 400 });
    if (values.DISCORD_BOT_TOKEN && (values.DISCORD_BOT_TOKEN.length < 20 || values.DISCORD_BOT_TOKEN.length > 300)) return Response.json({ error: "Bot Token tidak valid." }, { status: 400 });
    if (values.DISCORD_OAUTH_CLIENT_SECRET && values.DISCORD_OAUTH_CLIENT_SECRET.length > 300) return Response.json({ error: "OAuth Client Secret terlalu panjang." }, { status: 400 });
    if (values.DISCORD_OAUTH_REDIRECT_URI) {
      try { const parsed = new URL(values.DISCORD_OAUTH_REDIRECT_URI); if (parsed.protocol !== "https:" || parsed.pathname !== "/auth/discord/callback") throw new Error(); }
      catch { return Response.json({ error: "Redirect URI harus HTTPS dan berakhir dengan /auth/discord/callback." }, { status: 400 }); }
    }
    const entries = Object.entries(values).filter(([, value]) => value !== "");
    const statements = [];
    for (const [key, value] of entries) {
      const encrypted = await encryptValue(env, value);
      statements.push(env.DB.prepare("INSERT INTO account_secure_settings(setting_key,encrypted_value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(setting_key) DO UPDATE SET encrypted_value=excluded.encrypted_value,updated_at=CURRENT_TIMESTAMP").bind(key, encrypted));
    }
    if (statements.length) await env.DB.batch(statements);
    await env.DB.prepare("INSERT INTO account_audit_logs(actor_discord_id,event_type,detail) VALUES(?,?,?)")
      .bind(session.discord_id || session.username, "configuration_updated", JSON.stringify({ keys: entries.map(([key]) => key) })).run();
    return Response.json({ ok: true, saved: entries.map(([key]) => key) });
  }

  if (url.pathname === "/api/account/users" && request.method === "GET") {
    if (session.role !== "owner") return Response.json({ error: "Hanya Owner yang dapat mengelola akun." }, { status: 403 });
    const users = await env.DB.prepare("SELECT discord_id,username,role,active,last_login_at,created_at FROM account_users ORDER BY role,username").all();
    return Response.json({ ok: true, users: users.results || [] });
  }

  if (url.pathname === "/api/account/users" && request.method === "POST") {
    if (session.role !== "owner") return Response.json({ error: "Hanya Owner yang dapat mengelola akun." }, { status: 403 });
    const body = await request.json().catch(() => ({}));
    const id = String(body.discordId || "").trim();
    const role = String(body.role || "");
    const username = cookieSafeText(body.username || "", 80);
    if (!/^\d{15,22}$/.test(id) || !["admin", "staff"].includes(role)) return Response.json({ error: "Discord User ID atau role tidak valid." }, { status: 400 });
    if (id === String(session.discord_id || "")) return Response.json({ error: "Role akun Owner tidak dapat diubah dari sini." }, { status: 400 });
    await env.DB.prepare("INSERT INTO account_users(discord_id,username,role,active,updated_at) VALUES(?,?,?,1,CURRENT_TIMESTAMP) ON CONFLICT(discord_id) DO UPDATE SET username=excluded.username,role=excluded.role,active=1,updated_at=CURRENT_TIMESTAMP")
      .bind(id, username, role).run();
    if (role === "admin") await env.DB.prepare("INSERT INTO store_admins(discord_id,label) VALUES(?,?) ON CONFLICT(discord_id) DO UPDATE SET label=excluded.label").bind(id, username).run();
    else await env.DB.prepare("DELETE FROM store_admins WHERE discord_id=?").bind(id).run();
    await env.DB.prepare("INSERT INTO account_audit_logs(actor_discord_id,event_type,detail) VALUES(?,?,?)")
      .bind(session.discord_id || session.username, "account_role_updated", JSON.stringify({ discordId: id, role })).run();
    return Response.json({ ok: true });
  }

  const deleteUser = url.pathname.match(/^\/api\/account\/users\/(\d{15,22})$/);
  if (deleteUser && request.method === "DELETE") {
    if (session.role !== "owner") return Response.json({ error: "Hanya Owner yang dapat mengelola akun." }, { status: 403 });
    if (deleteUser[1] === String(session.discord_id || "")) return Response.json({ error: "Akun yang sedang digunakan tidak dapat dihapus." }, { status: 400 });
    await env.DB.batch([
      env.DB.prepare("DELETE FROM account_users WHERE discord_id=?").bind(deleteUser[1]),
      env.DB.prepare("DELETE FROM store_admins WHERE discord_id=?").bind(deleteUser[1])
    ]);
    await env.DB.prepare("INSERT INTO account_audit_logs(actor_discord_id,event_type,detail) VALUES(?,?,?)")
      .bind(session.discord_id || session.username, "account_access_revoked", JSON.stringify({ discordId: deleteUser[1] })).run();
    return Response.json({ ok: true });
  }

  return null;
}
