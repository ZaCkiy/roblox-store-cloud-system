(() => {
  "use strict";
  const endpoint = "/api/discord/channels";
  const registered = new Set();
  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));

  function render(select, channels, selectedId = "", placeholder = "Pilih channel Discord") {
    if (!select) return;
    const valid = channels.some(channel => String(channel.id) === String(selectedId));
    const options = ['<option value="">'+escapeHtml(placeholder)+'</option>'];
    for (const channel of channels) {
      const label = (channel.guildName ? channel.guildName + " · " : "") + "#" + channel.name;
      options.push('<option value="'+escapeHtml(channel.id)+'">'+escapeHtml(label)+'</option>');
    }
    select.innerHTML = options.join("");
    select.value = valid ? String(selectedId) : "";
    select.dataset.guildId = channels[0]?.guildId || "";
    select.disabled = channels.length === 0;
    select.setAttribute("aria-busy", "false");
    const status = select.dataset.channelStatus ? document.getElementById(select.dataset.channelStatus) : null;
    if (status) status.textContent = channels.length
      ? (channels.length + " channel tersedia dari " + (channels[0]?.guildName || "Guild aktif") + ".")
      : "Tidak ada channel teks yang dapat diakses bot pada Guild ini.";
  }

  async function fetchChannels() {
    const response = await fetch(endpoint, { credentials: "same-origin", cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Gagal memuat channel Discord.");
    return data;
  }

  async function load(select, selectedId = select?.value || "", placeholder) {
    if (!select) return [];
    registered.add(select);
    select.disabled = true;
    select.setAttribute("aria-busy", "true");
    select.innerHTML = '<option value="">Memuat channel Discord...</option>';
    try {
      const data = await fetchChannels();
      render(select, data.channels || [], selectedId, placeholder);
      select.dataset.guildId = data.guildId || "";
      const status = select.dataset.channelStatus ? document.getElementById(select.dataset.channelStatus) : null;
      if (status) status.textContent = (data.channels || []).length
        ? (data.channels.length + " channel tersedia dari " + (data.channels[0]?.guildName || "Guild aktif") + ".")
        : "Tidak ada channel teks yang dapat diakses bot pada Guild ini.";
      return data.channels || [];
    } catch (error) {
      select.innerHTML = '<option value="">'+escapeHtml(error.message)+'</option>';
      select.disabled = true;
      const status = select.dataset.channelStatus ? document.getElementById(select.dataset.channelStatus) : null;
      if (status) status.textContent = error.message;
      throw error;
    } finally {
      select.setAttribute("aria-busy", "false");
    }
  }

  async function refreshAll() {
    await Promise.all([...registered].filter(select => select.isConnected).map(select => {
      const current = select.value;
      return load(select, current).catch(() => []);
    }));
  }

  const register = select => load(select, select?.dataset.selected || "").catch(() => []);
  window.DCStoreChannelSelect = Object.freeze({ load, register, render, refreshAll, fetchChannels });
  document.addEventListener("dcstore:guild-changed", refreshAll);

})();
