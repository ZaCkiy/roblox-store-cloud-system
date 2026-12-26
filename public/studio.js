(()=>{
const h=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
document.head.insertAdjacentHTML("beforeend",`<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@500;700;900&display=swap"><style>
body,button,input,select,textarea{font-family:Montserrat,system-ui,sans-serif}h1,h2,h3,.tab,button{font-weight:900}
.logo{width:44px;height:44px;cursor:pointer;margin-right:10px;vertical-align:middle}
#panel-studio .cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:16px}
.dc{background:#313338;color:#dbdee1;border-radius:16px;padding:16px;font:500 15px/1.4 "gg sans","Noto Sans",sans-serif;white-space:pre-wrap;overflow-wrap:anywhere}
.dc b.who{color:#fff}.dc h3{font:700 17px "gg sans","Noto Sans",sans-serif;margin:4px 0;color:#fff}
.dc .btn{display:inline-block;margin-top:8px;background:#4e5058;color:#fff;border-radius:8px;padding:7px 16px}
.item{display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;background:var(--high);border-radius:16px;padding:12px;margin-top:8px}
.tabs{flex-wrap:wrap}
footer{margin-top:24px;color:var(--muted);text-align:center;font-size:13px}
</style>`);
document.querySelector(".tabs").insertAdjacentHTML("beforeend",'<button class="tab" data-tab="studio" onclick="tab(\'studio\')">✎ Pesan</button>');
$("app").insertAdjacentHTML("beforeend",`<section id="panel-studio" class="hidden"><div class="cols">
<div class="card"><h2>Pembuat Pesan</h2><label class="label">Saluran</label><select id="sCh"></select>
<label class="label">Isi pesan</label><textarea id="sText" rows="7" maxlength="2000" placeholder="### Judul&#10;* Item - 1 - Rp.1000"></textarea>
<button type="button" class="secondary" id="sStock">Isi dari stok produk</button>
<label class="label">Teks tombol (opsional)</label><input id="sLabel" maxlength="80"><label class="label">Link tombol</label><input id="sUrl" type="url" placeholder="https://">
<label class="label">Waktu kirim (kosong = sekarang)</label><input id="sAt" type="datetime-local">
<label class="label">Berulang</label><select id="sRep"><option value="0">Tidak</option><option value="60">Setiap jam</option><option value="1440">Setiap hari</option><option value="10080">Setiap minggu</option></select>
<div class="row" style="margin-top:14px"><button type="button" id="sGo">Kirim sekarang</button><button type="button" class="secondary" id="sNew">Pesan baru</button></div></div>
<div class="card"><h2>Pratinjau Discord</h2><div class="dc" id="sView"></div><h2>Riwayat &amp; Jadwal</h2><div id="sList"></div></div></div></section>`);
const logo='<img class="logo" src="/icon-image/home.png" alt="Beranda" width="44" height="44">';
document.querySelector("#app header h1").insertAdjacentHTML("afterbegin",logo);
document.querySelector("#app header .logo").onclick=()=>tab("home");
document.querySelector("main").insertAdjacentHTML("beforeend",'<footer>Roblox Store Control Panel · <a style="color:inherit" href="https://github.com/ZaCkiy/roblox-store-cloud-system">GitHub</a></footer>');

let messages=[],editing=null;
const call=async body=>{const r=await fetch("/api/studio",body&&{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||"Gagal ("+r.status+")");return d};
const say=t=>$("notice").textContent=t;
const sent=()=>messages.find(m=>m.id===editing)?.message_id;
const preview=()=>{
 const body=h($("sText").value||"Pratinjau pesan akan tampil di sini.").replace(/^#{1,3} (.*)$/gm,"<h3>$1</h3>").replace(/^[*-] /gm,"• ").replace(/\*\*(.+?)\*\*/g,"<b>$1</b>");
 $("sView").innerHTML='<b class="who">Bot Toko</b> <small>APP</small><div>'+body+'</div>'+($("sLabel").value&&$("sUrl").value?'<span class="btn">'+h($("sLabel").value)+' ↗</span>':'');
 $("sGo").textContent=sent()?"Perbarui pesan Discord":$("sAt").value?"Jadwalkan":"Kirim sekarang";
};
const reset=()=>{editing=null;["sText","sLabel","sUrl","sAt"].forEach(i=>$(i).value="");$("sRep").value="0";$("sCh").disabled=false;preview()};
const refresh=async()=>{
 const d=await call(),ch=$("sCh").value;messages=d.messages;
 $("sCh").innerHTML=d.channels.map(c=>'<option value="'+c.id+'">'+h(c.name)+'</option>').join("");if(ch)$("sCh").value=ch;
 $("sList").innerHTML=messages.map(m=>'<div class="item"><span>'+h(m.content.slice(0,40))+'<br><small class="muted">'+(m.error?"Gagal: "+h(m.error):m.next_at?"Terjadwal "+new Date(m.next_at).toLocaleString("id-ID"):"Terkirim")+'</small></span><span><button type="button" class="secondary" data-edit="'+m.id+'">Edit</button> <button type="button" class="danger" data-del="'+m.id+'">Hapus</button></span></div>').join("")||'<p class="muted">Belum ada pesan.</p>';
};
$("panel-studio").addEventListener("input",preview);
$("sNew").onclick=reset;
$("sStock").onclick=async()=>{try{const d=await(await fetch("/api/overview")).json();$("sText").value="### Stok Monitoring\n"+d.products.filter(p=>p.active).map(p=>"* "+p.name+" - "+p.stock+" - Rp."+Number(p.price_idr).toLocaleString("id-ID")).join("\n");preview()}catch{say("Stok produk gagal dimuat.")}};
$("sGo").onclick=async()=>{
 if(!confirm(sent()?"Perbarui pesan di Discord?":"Lanjutkan kirim/jadwalkan pesan ini?"))return;
 $("sGo").disabled=true;
 try{const at=$("sAt").value;await call({id:editing,channel_id:$("sCh").value,content:$("sText").value,label:$("sLabel").value,url:$("sUrl").value,next_at:at?new Date(at).getTime():null,repeat_min:$("sRep").value});reset();await refresh();say("Pesan tersimpan.")}
 catch(e){say(e.message)}finally{$("sGo").disabled=false}
};
$("sList").onclick=async e=>{
 const {edit,del}=e.target.dataset;
 try{
  if(del&&confirm("Hapus dari daftar? Pesan di Discord tidak ikut terhapus.")){await call({action:"delete",id:del});reset();await refresh()}
  const m=messages.find(x=>x.id===edit);if(!m)return;
  editing=m.id;$("sCh").value=m.channel_id;$("sCh").disabled=!!m.message_id;$("sText").value=m.content;$("sLabel").value=m.label;$("sUrl").value=m.url;$("sRep").value=m.repeat_min;
  $("sAt").value=m.next_at&&!m.message_id?new Date(m.next_at-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16):"";preview();$("sText").focus();
 }catch(err){say(err.message)}
};
const base=window.tab;
window.tab=n=>{const on=n==="studio";base(n);$("panel-studio").classList.toggle("hidden",!on);
 if(on){$("panel-home").classList.add("hidden");document.querySelectorAll(".tab").forEach(x=>x.classList.toggle("active",x.dataset.tab===n));refresh().catch(e=>say(e.message))}};
preview();if(location.hash==="#studio"&&!$("app").classList.contains("hidden"))tab("studio");
new MutationObserver(()=>{if(location.hash==="#studio"&&!$("app").classList.contains("hidden"))tab("studio")}).observe($("app"),{attributeFilter:["class"]});
})();
// Pratinjau Discord untuk aksi yang sudah ada + identitas visual.
(()=>{
const h=s=>String(s??"").replace(/[&<>]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;"}[c]));
const md=s=>h(s).replace(/^#{1,3} (.*)$/gm,"<h3>$1</h3>").replace(/^[*-] /gm,"• ").replace(/\*\*(.+?)\*\*/g,"<b>$1</b>");
const box=(card,title)=>{card.insertAdjacentHTML("beforeend",'<h3 style="margin-top:20px">'+title+'</h3><div class="dc" aria-live="polite"></div>');return card.lastElementChild};
const show=(el,text)=>el.innerHTML='<b class="who">Bot Toko</b> <small>APP</small><div>'+md(text)+'</div>';

const dm=box($("panel-botChat").querySelector(".card"),"Pratinjau DM");
const drawDm=()=>show(dm,$("botChatMessage")?.value||"Pesan DM akan tampil di sini.");
$("panel-botChat").addEventListener("input",drawDm);drawDm();

const list=box($("panel-home").querySelector(".card"),"Pratinjau Pricelist");
show(list,"Buka Beranda setelah login untuk memuat data.");
const drawList=async()=>{try{
 const r=await fetch("/api/limited-inventory");if(!r.ok)return;
 const items=(await r.json()).items.filter(i=>i.stock>0);
 show(list,"### Pricelist Limited Item\n"+(items.slice(0,15).map(i=>"* "+i.name+" - "+i.stock+" - "+(i.price_idr?"Rp."+Number(i.price_idr).toLocaleString("id-ID"):"harga belum diatur")).join("\n")||"Belum ada item berstok.")+(items.length>15?"\n… "+(items.length-15)+" item lain":"")+"\n\nRingkasan data; susunan di Discord bisa berbeda dan juga memuat produk manual.");
}catch{show(list,"Data inventory gagal dimuat.")}};
new MutationObserver(()=>{if(!$("app").classList.contains("hidden"))drawList()}).observe($("app"),{attributeFilter:["class"]});
document.querySelector('[data-tab="home"]').addEventListener("click",drawList);

const icon=(n,s)=>'<img src="/icon-image/'+n+'.png" alt="" width="'+s+'" height="'+s+'" loading="lazy" decoding="async">';
document.querySelector("#login .hero")?.insertAdjacentHTML("afterbegin",'<div style="display:flex;gap:12px;margin-bottom:8px">'+["price_tag","chat_bubble","checklist"].map(n=>icon(n,56)).join("")+'</div>');
document.head.insertAdjacentHTML("beforeend",'<style>h1{font-size:clamp(20px,5vw,30px)}h2{font-size:clamp(17px,4vw,22px)}.card+.card{margin-top:16px}#panel-studio .card+.card{margin-top:0}@media(max-width:600px){.tabs{display:grid;grid-template-columns:1fr 1fr;position:static}.row>button{flex:1}}</style>');
})();
