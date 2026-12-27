// Lapisan tampilan saja: tidak mengubah request, endpoint, atau fungsi yang sudah ada.
(()=>{
const el=(tag,props={})=>Object.assign(document.createElement(tag),props);
const watch=(node,fn,opt={childList:true})=>new MutationObserver(fn).observe(node,opt);
const bar=el("div",{id:"bar"}),toast=el("div",{id:"toast"});toast.setAttribute("role","status");document.body.append(bar,toast);

// Landing: kolom info di samping form login
const login=$("login"),form=el("div");form.append(...login.childNodes);
login.append(el("div",{className:"hero",innerHTML:"<h2>Kelola toko Roblox dan bot Discord dari satu tempat</h2><ul><li>Atur produk, stok, dan kode diskon</li><li>Publikasikan menu toko ke Discord</li><li>Pantau transaksi dan log pembelian</li></ul>"}),form);
const eye=el("button",{type:"button",className:"secondary",textContent:"Lihat password"});
eye.onclick=()=>{const p=$("password"),show=p.type==="password";p.type=show?"text":"password";eye.textContent=show?"Sembunyikan password":"Lihat password"};
$("password").after(eye);
$("password").addEventListener("keydown",e=>{if(e.key==="Enter")window.login()});

// Loading dan umpan balik
let clicked=null,pending=0,failed=false,timer;
document.addEventListener("click",e=>{clicked=e.target.closest("button")},true);
const realFetch=window.fetch;
window.fetch=async(...args)=>{
 const button=clicked;clicked=null;pending++;failed=false;bar.classList.add("on");button?.setAttribute("aria-busy","true");
 try{const r=await realFetch(...args);failed=!r.ok;return r}
 catch(e){failed=true;throw e}
 finally{button?.removeAttribute("aria-busy");if(!--pending)bar.classList.remove("on")}
};
const say=node=>{const text=node.textContent;if(!text)return;
 toast.textContent=text;toast.className=failed?"bad":"";clearTimeout(timer);timer=setTimeout(()=>toast.textContent="",4000);
 if(failed&&node.id==="loginMsg"){login.classList.remove("shake");void login.offsetWidth;login.classList.add("shake")}};
["notice","loginMsg"].forEach(id=>watch($(id),()=>say($(id))));

// Kartu statistik
const stats=el("div",{className:"stats"});$("overview").after(stats);
watch($("overview"),()=>{const d=state.data;if(!d)return;$("overview").hidden=true;
 stats.innerHTML=[["Transaksi",d.tx],["Omzet (Rp)",d.revenue],["Produk terjual",d.sold]].map(([n,v])=>'<div class="stat"><span class="muted">'+n+'</span><b>'+Number(v||0).toLocaleString("id-ID")+'</b></div>').join("")});

// Cari dan filter produk
const list=$("productsList"),tools=el("div",{className:"tools",innerHTML:'<input type="search" aria-label="Cari produk" placeholder="Cari nama atau kategori"><select aria-label="Filter status"><option value="">Semua</option><option value="· Aktif">Aktif</option><option value="· Nonaktif">Nonaktif</option></select>'}),none=el("p",{className:"muted",textContent:"Tidak ada produk yang cocok.",hidden:true});
list.before(tools);list.after(none);
const filter=()=>{const q=tools.firstChild.value.toLowerCase(),s=tools.lastChild.value,cards=[...list.querySelectorAll(":scope>article")];
 cards.forEach(c=>{const name=c.querySelector(".name"),meta=name.nextElementSibling.textContent;c.hidden=!((name.textContent+" "+meta).toLowerCase().includes(q)&&meta.includes(s))});
 none.hidden=!cards.length||cards.some(c=>!c.hidden)};
tools.oninput=filter;watch(list,filter);
if(!list.children.length)list.innerHTML='<div class="skel"></div>'.repeat(4);

// Ingat tab terakhir lewat #alamat
document.querySelector(".tabs").addEventListener("click",e=>{const t=e.target.closest(".tab");if(t){history.replaceState(null,"","#"+t.dataset.tab);t.scrollIntoView({inline:"nearest",block:"nearest"})}});
const restore=()=>{const n=location.hash.slice(1);if(!$("app").classList.contains("hidden")&&$("panel-"+n))tab(n)};
watch($("app"),restore,{attributeFilter:["class"]});restore();

 
// Associate visible form labels with their adjacent controls, including
// controls rendered later by the Control Panel's dynamic editors.
let generatedControlId = 0;
const associateFormLabels = root => {
 const labels = [];
 if (root?.nodeType === 1 && root.matches?.("label.label")) labels.push(root);
 root?.querySelectorAll?.("label.label").forEach(label => labels.push(label));
 for (const label of labels) {
  if (label.htmlFor || label.querySelector("input,select,textarea")) continue;
  const control = label.nextElementSibling;
  if (!control || !/^(INPUT|SELECT|TEXTAREA)$/.test(control.tagName)) continue;
  if (!control.id) {
   let id;
   do { id = "cp-field-" + (++generatedControlId); }
   while (document.getElementById(id));
   control.id = id;
  }
  label.htmlFor = control.id;
 }
};
associateFormLabels(document);
new MutationObserver(records => {
 for (const record of records) {
  for (const node of record.addedNodes) {
   if (node.nodeType === 1) associateFormLabels(node);
  }
 }
}).observe(document.body, { childList: true, subtree: true });

// Tab Pembuat Pesan
document.body.append(el("script",{src:"/studio.js?v=20261227-message-studio-history-v1"}),el("script",{src:"/compact.js"}));

 // Shared Discord Guild channel selector. Reused by Beranda, Message Studio,
 // and future settings panels so every destination follows Account > Guild ID.
 const channelSelect = (() => {
  const registered = new Set();
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
   "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  }[char]));
  const fetchChannels = async () => {
   const response = await fetch("/api/discord/channels", { credentials:"same-origin", cache:"no-store" });
   const data = await response.json().catch(() => ({}));
   if (!response.ok) throw new Error(data.error || "Gagal memuat channel Discord.");
   return data;
  };
  const render = (select, channels, selectedId = "", placeholder = "Pilih channel Discord") => {
   if (!select) return;
   const valid = channels.some(channel => String(channel.id) === String(selectedId));
   const options = ['<option value="">'+esc(placeholder)+'</option>'];
   for (const channel of channels) {
    options.push('<option value="'+esc(channel.id)+'">'+esc((channel.guildName ? channel.guildName+" · " : "")+"#"+channel.name)+'</option>');
   }
   select.innerHTML = options.join("");
   select.value = valid ? String(selectedId) : "";
   select.dataset.guildId = channels[0]?.guildId || "";
   select.disabled = channels.length === 0;
   select.setAttribute("aria-busy","false");
   const status = select.dataset.channelStatus ? document.getElementById(select.dataset.channelStatus) : null;
   if (status) status.textContent = channels.length
    ? channels.length+" channel tersedia dari "+(channels[0]?.guildName || "Guild aktif")+"."
    : "Tidak ada channel teks yang dapat diakses bot pada Guild ini.";
  };
  const load = async (select, selectedId = select?.value || "", placeholder) => {
   if (!select) return [];
   registered.add(select);
   select.disabled = true;
   select.setAttribute("aria-busy","true");
   select.innerHTML = '<option value="">Memuat channel Discord...</option>';
   try {
    const data = await fetchChannels();
    render(select, data.channels || [], selectedId, placeholder);
    select.dataset.guildId = data.guildId || "";
    return data.channels || [];
   } catch (error) {
    select.innerHTML = '<option value="">'+esc(error.message)+'</option>';
    select.disabled = true;
    const status = select.dataset.channelStatus ? document.getElementById(select.dataset.channelStatus) : null;
    if (status) status.textContent = error.message;
    throw error;
   } finally { select.setAttribute("aria-busy","false"); }
  };
  const refreshAll = async () => Promise.all([...registered].filter(select => select.isConnected).map(select => load(select, select.value).catch(() => [])));
  const register = select => load(select, select?.dataset.selected || "").catch(() => []);
  document.addEventListener("dcstore:guild-changed", refreshAll);
  return Object.freeze({ load, register, render, refreshAll, fetchChannels });
 })();
 window.DCStoreChannelSelect = channelSelect;
})();
