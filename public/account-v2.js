(() => {
  const $ = id => document.getElementById(id);
  const request = async (path, method = "GET", body) => {
    const response = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store"
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Permintaan gagal. Coba lagi.");
    return data;
  };
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
  const roleName = role => ({ owner: "Owner", admin: "Admin", staff: "Staff" }[role] || role || "User");
  let account = null;
  let config = null;

  const style = document.createElement("link");
  style.rel = "stylesheet";
  style.href = "/account-v2.css";
  document.head.append(style);

  const panel = document.createElement("section");
  panel.id = "panel-account";
  panel.className = "hidden account-v2";
  panel.innerHTML = `
    <div class="account-heading">
      <div><h2>Account & Configuration</h2><p class="muted">Kelola identitas admin, akses akun, dan koneksi Discord dalam satu tempat.</p></div>
      <span class="account-version">V2</span>
    </div>
    <section class="account-profile">
      <div class="account-avatar" id="accountAvatar">DS</div>
      <div class="account-profile-copy"><strong id="accountName">Memuat akun...</strong><span id="accountMeta">Memeriksa sesi dan izin</span></div>
      <span id="accountRole" class="account-role">-</span>
    </section>
    <section class="account-section" id="accountConfigSection">
      <div class="account-section-heading"><div><h3>Discord Configuration</h3><p class="muted">Konfigurasi disimpan terenkripsi di D1. Worker bindings tetap menjadi fallback.</p></div><span class="account-status" id="discordConfigStatus">Memeriksa...</span></div>
      <div class="account-grid">
        <label>Application ID<input id="accApplicationId" inputmode="numeric" autocomplete="off" placeholder="Discord Application ID"></label>
        <label>Guild ID<input id="accGuildId" inputmode="numeric" autocomplete="off" placeholder="Discord Server ID"></label>
        <label class="account-wide">Public Key<input id="accPublicKey" autocomplete="off" spellcheck="false" placeholder="64 karakter hexadecimal"></label>
        <label class="account-wide">OAuth Redirect URI<input id="accRedirectUri" type="url" autocomplete="url" placeholder="https://domain/auth/discord/callback"></label>
        <label>Bot Token<input id="accBotToken" type="password" autocomplete="new-password" placeholder="Kosongkan untuk mempertahankan token tersimpan"><small>Token tidak pernah ditampilkan kembali.</small></label>
        <label>OAuth Client Secret<input id="accOAuthSecret" type="password" autocomplete="new-password" placeholder="Masukkan Discord OAuth Client Secret"><small>Wajib untuk mengaktifkan login Discord.</small></label>
      </div>
      <div class="account-actions"><button id="accSaveConfig" type="button">Simpan konfigurasi</button><span class="muted" id="accConfigMessage" role="status" aria-live="polite"></span></div>
      <div class="account-note"><strong>Redirect URI untuk Discord Developer Portal</strong><code id="accRedirectPreview">-</code><button type="button" class="secondary" id="accCopyRedirect">Salin URI</button></div>
    </section>

    <section class="account-section account-owner-only" id="accountStoreSection">
      <div class="account-section-heading"><div><h3>Store & Discord Operations</h3><p class="muted">Pengaturan identitas toko, channel operasional, dan status layanan. Nilai ini tetap dipakai oleh Discord bot.</p></div><span class="account-status">Owner managed</span></div>
      <div class="account-grid">
        <label>Nama toko<input id="accStoreName" maxlength="100"></label>
        <label>Judul dashboard Discord<input id="accDashboardTitle" maxlength="100"></label>
        <label>Dashboard Channel ID<input id="accDashboardChannel" inputmode="numeric"></label>
        <label>Admin Claim Channel ID<input id="accAdminClaimChannel" inputmode="numeric"></label>
        <label>Ticket Channel ID<input id="accTicketChannel" inputmode="numeric"></label>
        <label>Buyer List Channel ID<input id="accBuyerListChannel" inputmode="numeric"></label>
        <label>Review Channel ID<input id="accReviewChannel" inputmode="numeric"></label>
        <label>Owner Discord User ID<input id="accOwnerDiscordId" inputmode="numeric"></label>
        <label>Warna Dashboard<input id="accDashboardColor" placeholder="5865F2"></label>
        <label>Status toko<select id="accOperationalStatus"><option>OPEN</option><option>CLOSED</option><option>BREAK</option></select></label>
        <label>Batas Top Buyer<input id="accTopBuyerLimit" type="number" min="1" max="25"></label>
        <label class="account-wide">Instruksi pembayaran manual<textarea id="accPaymentInstructions" rows="3"></textarea></label>
      </div>
      <div class="account-actions"><button id="accSaveStore" type="button">Simpan pengaturan toko</button><span class="muted" id="accStoreMessage" role="status" aria-live="polite"></span></div>
    </section>
    <section class="account-section account-owner-only" id="accountUsersSection">
      <div class="account-section-heading"><div><h3>Account Access</h3><p class="muted">Atur siapa yang dapat masuk ke Control Panel.</p></div><span class="account-status">Owner managed</span></div>
      <div class="account-user-form">
        <label>Discord User ID<input id="accUserId" inputmode="numeric" placeholder="15-22 digit Discord ID"></label>
        <label>Nama tampilan<input id="accUserName" maxlength="80" placeholder="Nama admin atau staff"></label>
        <label>Role<select id="accUserRole"><option value="admin">Admin</option><option value="staff">Staff</option></select></label>
        <button type="button" id="accAddUser">Tambah akses</button>
      </div>
      <div id="accUsersList" class="account-users-list"><p class="muted">Memuat daftar akun...</p></div>
    </section>
    <div class="account-footnote">Login password lama tetap tersedia sebagai jalur pemulihan. Fungsi produk, inventori, tiket, pembayaran, transaksi, dan Beranda tidak diubah oleh modul akun ini.</div>
  `;
  const anchor = document.getElementById("panel-home");
  if (anchor) anchor.insertAdjacentElement("afterend", panel);

  const login = $("login");
  if (login && !document.getElementById("discordOAuthLogin")) {
    const row = document.createElement("div");
    row.className = "account-login-row";
    row.innerHTML = '<a class="account-oauth-button" id="discordOAuthLogin" href="/auth/discord">Masuk dengan Discord</a><span>atau gunakan username dan password di bawah ini.</span>';
    const existing = login.querySelector(".row");
    if (existing) existing.insertAdjacentElement("afterend", row);
    else login.append(row);
  }

  const header = document.querySelector("#app header");
  if (header && !document.getElementById("accountHeaderProfile")) {
    const profile = document.createElement("details");
    profile.id = "accountHeaderProfile";
    profile.className = "account-profile-menu";
    profile.innerHTML = '<summary class="account-header-profile"><span class="account-header-avatar">DS</span><span class="account-header-copy"><strong>Account</strong><small>Profile & settings</small></span><span class="account-menu-chevron" aria-hidden="true">⌄</span></summary><div class="account-profile-dropdown"><button type="button" data-profile-settings>Account & Configuration</button><button type="button" data-profile-logout>Logout</button></div>';
    profile.querySelector("[data-profile-settings]").addEventListener("click", () => {
      profile.open = false;
      window.tab("account");
    });
    profile.querySelector("[data-profile-logout]").addEventListener("click", () => window.logout());
    const logout = header.querySelector('button[onclick*="logout"]');
    if (logout) logout.hidden = true;
    header.append(profile);
  }

  const showMessage = (id, message, bad = false) => {
    const node = $(id);
    if (!node) return;
    node.textContent = message;
    node.classList.toggle("is-error", bad);
    node.classList.toggle("is-success", !bad && Boolean(message));
  };

  async function loadAccount() {
    try {
      const data = await request("/api/account/me");
      account = data.account;
      $("accountName").textContent = account.discordUsername || account.username;
      $("accountMeta").textContent = account.discordId ? "Discord ID: " + account.discordId : "Akun Control Panel lokal";
      $("accountRole").textContent = roleName(account.role);
      const avatar = $("accountAvatar");
      if (account.avatar) {
        avatar.innerHTML = '<img alt="" src="' + esc(account.avatar) + '">';
      } else {
        avatar.textContent = (account.username || "DS").slice(0, 2).toUpperCase();
      }
      const profile = $("accountHeaderProfile");
      if (profile) {
        profile.querySelector("strong").textContent = account.discordUsername || account.username;
        profile.querySelector("small").textContent = roleName(account.role);
        if (account.avatar) profile.querySelector(".account-header-avatar").innerHTML = '<img alt="" src="' + esc(account.avatar) + '">';
      }
      document.querySelectorAll(".account-owner-only").forEach(node => {
        node.hidden = account.role !== "owner";
      });
      const canViewConfig = account.role === "owner";
      $("accountConfigSection").hidden = !canViewConfig;
      if (canViewConfig) {
        await loadConfig();
        await loadStoreSettings();
      }
      if (account.role === "owner") await loadUsers();
    } catch (error) {
      $("accountName").textContent = "Sesi belum aktif";
      $("accountMeta").textContent = "Login untuk membuka pengaturan akun.";
      $("accountRole").textContent = "-";
    }
  }

  async function loadConfig() {
    const data = await request("/api/account/config");
    config = data.config;
    $("accApplicationId").value = config.applicationId || "";
    $("accGuildId").value = config.guildId || "";
    $("accPublicKey").value = config.publicKey || "";
    $("accRedirectUri").value = config.redirectUri || "";
    $("accRedirectPreview").textContent = config.redirectUri || "-";
    $("discordConfigStatus").textContent = (config.botTokenConfigured ? "Bot token tersimpan" : "Bot token belum diatur") + " · " + (config.oauthSecretConfigured ? "OAuth siap" : "OAuth belum aktif");
  }


  async function loadStoreSettings() {
    const data = await request("/api/overview");
    const settings = data.data?.settings || {};
    const fields = {
      accStoreName:"store_name", accDashboardTitle:"dashboard_title",
      accDashboardChannel:"dashboard_channel_id", accAdminClaimChannel:"admin_claim_channel_id",
      accTicketChannel:"ticket_channel_id", accBuyerListChannel:"buyer_list_channel_id",
      accReviewChannel:"review_channel_id", accOwnerDiscordId:"owner_discord_id",
      accDashboardColor:"dashboard_color", accOperationalStatus:"operational_status",
      accTopBuyerLimit:"top_buyer_limit", accPaymentInstructions:"payment_instructions"
    };
    for (const [id,key] of Object.entries(fields)) {
      const node=$(id); if(node) node.value=settings[key] ?? (key==="top_buyer_limit" ? 5 : key==="operational_status" ? "OPEN" : "");
    }
  }

  async function loadUsers() {
    const data = await request("/api/account/users");
    const list = $("accUsersList");
    if (!data.users.length) {
      list.innerHTML = '<p class="muted">Belum ada akun Discord yang ditambahkan. Owner tetap memiliki akses utama.</p>';
      return;
    }
    list.innerHTML = data.users.map(user => `
      <div class="account-user-row">
        <div><strong>${esc(user.username || "Discord user")}</strong><small>${esc(user.discord_id)}</small></div>
        <span class="account-role">${esc(roleName(user.role))}</span>
        <span class="account-user-state ${user.active ? "active" : ""}">${user.active ? "Aktif" : "Nonaktif"}</span>
        <button type="button" class="secondary account-remove-user" data-remove-user="${esc(user.discord_id)}">Cabut akses</button>
      </div>`).join("");
  }

  $("accSaveConfig").addEventListener("click", async () => {
    const button = $("accSaveConfig");
    button.disabled = true;
    button.textContent = "Menyimpan...";
    showMessage("accConfigMessage", "");
    try {
      const body = {
        applicationId: $("accApplicationId").value.trim(),
        guildId: $("accGuildId").value.trim(),
        publicKey: $("accPublicKey").value.trim(),
        redirectUri: $("accRedirectUri").value.trim(),
        botToken: $("accBotToken").value,
        oauthClientSecret: $("accOAuthSecret").value
      };
      const previousGuildId = String(config?.guildId || "");
      await request("/api/account/config", "POST", body);
      $("accBotToken").value = "";
      $("accOAuthSecret").value = "";
      await loadConfig();
      if (previousGuildId !== String(config?.guildId || "")) {
        document.dispatchEvent(new CustomEvent("dcstore:guild-changed", { detail: { guildId: config.guildId } }));
      }
      showMessage("accConfigMessage", "Konfigurasi berhasil disimpan dan dienkripsi.");
    } catch (error) {
      showMessage("accConfigMessage", error.message, true);
    } finally {
      button.disabled = false;
      button.textContent = "Simpan konfigurasi";
    }
  });


  $("accSaveStore").addEventListener("click", async () => {
    const button=$("accSaveStore");
    button.disabled=true;button.textContent="Menyimpan...";
    showMessage("accStoreMessage","");
    const fields = {
      accStoreName:"store_name", accDashboardTitle:"dashboard_title",
      accDashboardChannel:"dashboard_channel_id", accAdminClaimChannel:"admin_claim_channel_id",
      accTicketChannel:"ticket_channel_id", accBuyerListChannel:"buyer_list_channel_id",
      accReviewChannel:"review_channel_id", accOwnerDiscordId:"owner_discord_id",
      accDashboardColor:"dashboard_color", accOperationalStatus:"operational_status",
      accTopBuyerLimit:"top_buyer_limit", accPaymentInstructions:"payment_instructions"
    };
    const body={};
    for(const [id,key] of Object.entries(fields)) body[key]=$(id).value.trim();
    try {
      await request("/api/settings","POST",body);
      showMessage("accStoreMessage","Pengaturan toko berhasil disimpan.");
    } catch(error) {
      showMessage("accStoreMessage",error.message,true);
    } finally {
      button.disabled=false;button.textContent="Simpan pengaturan toko";
    }
  });

  $("accAddUser").addEventListener("click", async () => {
    const button = $("accAddUser");
    button.disabled = true;
    try {
      await request("/api/account/users", "POST", {
        discordId: $("accUserId").value.trim(),
        username: $("accUserName").value.trim(),
        role: $("accUserRole").value
      });
      $("accUserId").value = "";
      $("accUserName").value = "";
      await loadUsers();
      showMessage("accConfigMessage", "Akses akun berhasil diperbarui.");
    } catch (error) {
      showMessage("accConfigMessage", error.message, true);
    } finally {
      button.disabled = false;
    }
  });

  $("accUsersList").addEventListener("click", async event => {
    const button = event.target.closest("[data-remove-user]");
    if (!button) return;
    const id = button.dataset.removeUser;
    if (!confirm("Cabut akses Discord ID " + id + "?")) return;
    button.disabled = true;
    try {
      await request("/api/account/users/" + encodeURIComponent(id), "DELETE");
      await loadUsers();
      showMessage("accConfigMessage", "Akses berhasil dicabut.");
    } catch (error) {
      showMessage("accConfigMessage", error.message, true);
      button.disabled = false;
    }
  });

  $("accCopyRedirect").addEventListener("click", async () => {
    const value = $("accRedirectPreview").textContent;
    if (!value || value === "-") return;
    try {
      await navigator.clipboard.writeText(value);
      showMessage("accConfigMessage", "Redirect URI disalin.");
    } catch {
      showMessage("accConfigMessage", "Browser menolak akses clipboard. Salin URI secara manual.", true);
    }
  });

  const query = new URLSearchParams(location.search);
  const authErrors = {
    oauth_not_configured: "Login Discord belum siap. Isi Application ID dan OAuth Client Secret pada Account & Configuration.",
    oauth_invalid: "Link OAuth tidak valid. Mulai login Discord dari halaman ini.",
    oauth_expired: "Sesi OAuth kedaluwarsa. Coba login Discord lagi.",
    oauth_exchange: "Discord menolak pertukaran OAuth. Periksa Client Secret dan Redirect URI.",
    oauth_profile: "Profil Discord tidak dapat diverifikasi.",
    unauthorized: "Akun Discord ini belum diberi akses ke DC STORE Control Panel.",
    oauth_callback: "Login Discord gagal diproses. Coba lagi."
  };
  const errorCode = query.get("account_error");
  if (errorCode && authErrors[errorCode]) {
    const target = $("loginMsg");
    if (target) target.textContent = authErrors[errorCode];
  }
  if (query.get("account") === "connected") history.replaceState(null, "", location.pathname + location.hash);

  const originalTab = window.tab;
  if (typeof originalTab === "function") {
    window.tab = name => {
      if (name !== "account") return originalTab(name);
      document.querySelectorAll(".tab").forEach(button => { const active = button.dataset.tab === "account"; button.classList.toggle("active", active); button.setAttribute("aria-pressed", String(active)); });
      ["home","products","botChat","studio","account"].forEach(key => {
        const section = $("panel-" + key);
        if (section) section.classList.toggle("hidden", key !== "account");
      });
      loadAccount();
    };
  }

  const observeApp = new MutationObserver(() => {
    if (!$("app").classList.contains("hidden")) loadAccount();
  });
  observeApp.observe($("app"), { attributes: true, attributeFilter: ["class"] });
  if (!$("app").classList.contains("hidden")) loadAccount();
})();
