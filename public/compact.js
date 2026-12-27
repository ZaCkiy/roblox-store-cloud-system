// Tampilan ringkas Material You: hanya gaya dan label tombol, tanpa mengubah aksi.
(()=>{
document.head.insertAdjacentHTML("beforeend",`<style>
:root{--bg:#141318;--panel:#211f26;--high:#2b2930;--line:#49454f;--text:#e6e0e9;--muted:#cac4d0;--accent:#d0bcff;--on:#381e72;--tonal:#4a4458;--on-tonal:#e8def8}
body{background:var(--bg)!important;font-size:14px}
.card{background:var(--panel)!important;border:0!important;border-radius:20px!important;padding:16px!important;margin:12px 0!important}
.products,#limitedInventoryList{display:grid!important;grid-template-columns:repeat(auto-fill,minmax(148px,1fr))!important;gap:8px!important;margin-top:12px}
.product,.inventory-item{background:var(--high)!important;border:0!important;border-radius:16px!important;padding:10px!important;display:flex!important;flex-direction:column;gap:2px;min-width:0;font-size:12px}
.product img,.manual-placeholder{width:100%!important;height:72px!important;min-height:0!important;object-fit:contain;background:var(--panel)!important;border-radius:10px;margin:0 0 6px!important;display:grid;place-items:center}
.product .name,.inventory-name{font-size:13px;font-weight:700;overflow-wrap:anywhere}
.product .row{display:grid!important;grid-template-columns:1fr 1fr;gap:6px;margin-top:auto!important;padding-top:8px}
.inventory-info,.inventory-edit{display:flex;flex-direction:column;gap:6px;min-width:0;height:100%}
.inventory-item input{width:100%;min-width:0;padding:8px 10px!important}.inventory-item .label{margin:0}.manual-collection-fixed{font-size:10px;padding:4px 6px!important}
button{min-height:38px!important;padding:8px 14px!important;font-size:13px}
button svg,button.ic span{pointer-events:none}
button.ic{display:inline-flex;align-items:center;justify-content:center;gap:6px}
button.ic svg{width:18px;height:18px;flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.tabs{gap:6px}.tab{border-radius:999px!important}
@media(max-width:600px){.products,#limitedInventoryList{grid-template-columns:1fr 1fr!important}.card{padding:12px!important}}
</style>`);
const P={edit:"M4 20h4L19 9l-4-4L4 16zM13 7l4 4",del:"M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",save:"M5 4h11l3 3v13H5zM8 4v5h7M8 20v-6h8v6",sync:"M20 11a8 8 0 0 0-14-5L4 8M4 4v4h4M4 13a8 8 0 0 0 14 5l2-2M20 20v-4h-4",send:"M4 4l17 8-17 8 3-8zM7 12h14",add:"M12 5v14M5 12h14",clear:"M6 6l12 12M18 6L6 18",out:"M10 4H5v16h5M14 8l4 4-4 4M8 12h10",find:"M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16 16l4 4"};
// teks asli: [ikon, label singkat ("" = ikon saja)]
const M={"Edit":["edit",""],"Hapus":["del",""],"Logout":["out",""],"Bersihkan Form":["clear","Reset"],"Cari Pengguna":["find","Cari"],"Kirim DM":["send","Kirim"],"Kirim sekarang":["send","Kirim"],"Pesan baru":["add","Baru"],"Update Now":["sync","Update"],"Simpan Pengaturan":["save","Simpan"],"Simpan Harga":["save","Harga"],"Simpan Produk Manual":["save","Simpan"],"Terbitkan / Update Listing Discord":["send","Terbitkan"],"Sinkronkan daftar ke Discord":["sync","Sinkron"],"Isi dari stok produk":["add","Stok"]};
const paint=()=>document.querySelectorAll("button:not(.tab)").forEach(b=>{
 if(b.querySelector("svg"))return;
 const text=b.textContent.trim(),m=M[text];if(!m)return;
 b.title=text;b.setAttribute("aria-label",text);b.classList.add("ic");
 b.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+P[m[0]]+'"/></svg>'+(m[1]?"<span>"+m[1]+"</span>":"");
});
document.body.append(Object.assign(document.createElement("script"),{src:"/studio-plus.js"}));
document.body.append(Object.assign(document.createElement("script"),{src:"/ux.js"}));
new MutationObserver(paint).observe(document.body,{childList:true,subtree:true});paint();
})();
