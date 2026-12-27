// Lapisan UI/UX: tata letak, ikon, animasi. Aksi tetap memakai tombol dan input yang sudah ada.
(()=>{
const $=id=>document.getElementById(id),q=(s,r=document)=>r.querySelector(s),qa=(s,r=document)=>[...r.querySelectorAll(s)];
const svg=d=>'<svg class="ux-i" viewBox="0 0 24 24" aria-hidden="true"><path d="'+d+'"/></svg>';
const TAB={home:["Beranda","M3 11l9-8 9 8M5 10v10h14V10"],products:["Produk","M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"],studio:["Pesan","M4 4h16v12H9l-5 4z"]};
document.head.insertAdjacentHTML("beforeend",`<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@900&display=swap"><style>
body,body *{font-family:Montserrat,system-ui,sans-serif!important;font-weight:900!important;letter-spacing:.005em}
#v2Preview,#v2Preview *,.dc,.dc *{font-family:"gg sans","Noto Sans",sans-serif!important;font-weight:500!important}
#v2Preview :is(strong,b,h1,h2,h3,.v2-button){font-weight:700!important}
.ux-i{width:18px;height:18px;flex:none;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
#app header{position:sticky;top:0;z-index:8;background:#141318e6;backdrop-filter:blur(10px);padding:12px 0}
.tabs{display:flex!important}.tab{display:flex!important;align-items:center;justify-content:center;gap:10px}
@media(min-width:900px){
 body:has(#app:not(.hidden)){padding-left:212px!important;transition:padding .25s}main{max-width:1480px!important}
 .tabs{position:fixed!important;left:0;top:0;bottom:0;width:200px;margin:0!important;flex-direction:column;flex-wrap:nowrap!important;padding:16px 12px!important;background:#1c1b20!important;z-index:9;transition:width .25s}
 .tab{justify-content:flex-start;flex:none}
 body.ux-mini:has(#app:not(.hidden)){padding-left:84px!important}body.ux-mini .tabs{width:72px}body.ux-mini .tab span{display:none}}
.h-time{display:none!important}#v2Structure .v2-tree-type::after{content:""!important}
@media(max-width:899px){main{padding-bottom:96px!important}#uxSide{display:none!important}
 .tabs{position:fixed!important;inset:auto 0 0 0;top:auto!important;grid-template-columns:none!important;background:#1c1b20!important;padding:8px 8px calc(8px + env(safe-area-inset-bottom,0px))!important;z-index:9}.tab{flex:1;padding:8px!important}}
button,.tab,.product,.studio-history-item{transition:translate .15s,box-shadow .2s,filter .15s,transform .1s}
button:hover:not(:disabled){box-shadow:0 4px 14px #0007}button:active:not(:disabled){transform:scale(.95)}
.product:hover,.studio-history-item:hover{translate:0 -2px}
[id^=panel-]:not(.hidden){animation:uxpage .3s cubic-bezier(.2,.8,.2,1)}
@keyframes uxpage{from{opacity:0;transform:translateY(12px)}}@keyframes uxpop{from{scale:.94;opacity:0}}@keyframes uxglow{to{background-position:200% 0}}
#notice:not(:empty){animation:uxpop .25s}
#v2Send{background:linear-gradient(90deg,#d0bcff,#9fc2ff,#d0bcff)!important;background-size:200% 100%!important;animation:uxglow 4s linear infinite}
.card{margin:16px 0!important;padding:20px!important;min-width:0}
.ux-head{cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:12px}
.ux-head>.ux-i{transition:rotate .2s}.ux-shut>.ux-head>.ux-i{rotate:-90deg}.ux-shut>*:not(.ux-head){display:none!important}
@media(min-width:1100px){.studio-layout{display:grid!important;grid-template-columns:minmax(360px,var(--split,55%)) 14px minmax(320px,1fr)!important;gap:8px!important;align-items:start}}
#uxSplit{align-self:stretch;cursor:col-resize;border-radius:99px;background:#49454f;width:6px;margin:auto;touch-action:none}#uxSplit:hover,#uxSplit:focus-visible{background:#d0bcff}
@media(max-width:1099px){#uxSplit{display:none}}
.studio-layout>*{min-width:0}
#panel-studio #v2Structure{display:flex;flex-direction:column;gap:10px;max-height:none!important;overflow:visible!important;padding:12px!important}
#panel-studio #v2Structure .v2-tree-node{position:relative;display:grid!important;grid-template-columns:auto minmax(0,1fr) auto!important;grid-template-areas:"rel main act" "add add add";gap:10px 12px!important;align-items:center;margin:0 0 0 calc(var(--depth)*22px)!important;padding:12px!important;border:1px solid #49454f!important;border-radius:16px!important;background:#2b2930!important;cursor:grab}
#panel-studio #v2Structure .v2-tree-node.selected{border-color:transparent!important;background:linear-gradient(#2b2930,#2b2930) padding-box,linear-gradient(90deg,#d0bcff,#7fb4ff,#d0bcff) border-box!important;background-size:200% 100%!important;animation:uxglow 3s linear infinite}
#v2Structure .v2-tree-node.ux-over{outline:2px dashed #d0bcff}
#v2Structure .v2-tree-relation{grid-area:rel;margin:0!important;position:static!important;font-size:9px;padding:4px 7px;border-radius:99px;background:#4a4458;color:#e8def8}
#v2Structure .v2-tree-select{grid-area:main;text-align:left;background:none!important;color:inherit!important;box-shadow:none!important;padding:0!important;min-width:0}
#v2Structure :is(.v2-tree-type,.v2-tree-label){display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#v2Structure .v2-tree-type{font-size:10px;color:#cac4d0}
#v2Structure .v2-tree-actions{grid-area:act;display:flex!important;gap:6px;background:none!important;overflow:visible!important}
#v2Structure .v2-icon-action{width:34px!important;height:34px;min-height:34px!important;padding:0!important;display:grid;place-items:center;border:0!important;border-radius:50%!important;background:#3a3742!important;color:#e6e0e9!important}
#v2Structure .v2-remove{background:#4c2a31!important;color:#ffb4ab!important}#v2Structure .v2-icon-action:disabled{opacity:.3}
#v2Structure .v2-tree-add{grid-area:add;display:flex;flex-wrap:wrap;gap:8px;margin:0!important}#v2Structure .v2-tree-add select{flex:1;min-width:150px}
#v2Structure .ux-edit{width:100%;padding:8px!important}
@media(max-width:600px){#panel-studio #v2Structure .v2-tree-node{grid-template-columns:auto minmax(0,1fr)!important;grid-template-areas:"rel main" "act act" "add add";margin-left:calc(var(--depth)*12px)!important}}
#v2Properties .v2-property-row{display:grid!important;grid-template-columns:1fr!important;gap:6px}
#sList{display:grid;gap:10px}.studio-history-item{display:flex!important;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;background:#2b2930;border:0!important;border-radius:16px;padding:14px!important;min-width:0;overflow-wrap:anywhere}
.studio-history-main{flex:1 1 220px;min-width:0}.studio-history-actions{display:flex;gap:8px;margin-left:auto}
#v2Preview{overflow-wrap:anywhere;max-width:100%}#v2Preview .dc-link::after{content:""!important;display:inline-block;width:12px;height:12px;margin-left:6px;background:currentColor;mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='3'%3E%3Cpath d='M7 17L17 7M9 7h8v8'/%3E%3C/svg%3E") center/contain no-repeat}
@media(prefers-reduced-motion:reduce){*,*::before{animation:none!important;transition:none!important}}
</style>`);

// Ikon menggantikan simbol bawaan
const tabs=()=>qa(".tab").forEach(t=>{const d=TAB[t.dataset.tab];if(d&&!q("svg",t))t.innerHTML=svg(d[1])+"<span>"+d[0]+"</span>"});
const SYM=/[▾▧↗✎⌂▦✉⌄✓✕⋯↑↓]\uFE0F?\s?/g;
const clean=()=>{const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let n;while(n=w.nextNode()){const p=n.parentElement;
 if(p.closest("script,style,textarea,.v2-text")||!n.data.match(SYM))continue;n.data=n.data.replace(SYM,"")}};
// Accordion: klik judul kartu
const accordion=()=>qa("#app .card").forEach(c=>{if(c.dataset.ux)return;const h=q(":scope>h2,:scope>h3,:scope>.studio-section-heading,:scope>div:first-child:has(>h2,>h3,>div>h2,>div>h3)",c);if(!h)return;
 c.dataset.ux=1;h.classList.add("ux-head");h.tabIndex=0;h.insertAdjacentHTML("beforeend",svg("M6 9l6 6 6-6"));
 const toggle=e=>{if(!e.target.closest("button,input,select,a"))c.classList.toggle("ux-shut")};h.onclick=toggle;h.onkeydown=e=>{if(e.key==="Enter")toggle(e)}});
const tree=()=>qa("#v2Structure .v2-tree-node").forEach(n=>n.draggable=true);
let queued=false;const paint=()=>{queued=false;tabs();clean();accordion();tree()};
new MutationObserver(()=>{if(!queued){queued=true;requestAnimationFrame(paint)}}).observe(document.body,{childList:true,subtree:true,characterData:true});

// Sidebar yang bisa diciutkan
q(".tabs").insertAdjacentHTML("afterbegin",'<button type="button" id="uxSide" class="secondary" aria-label="Ciutkan sidebar">'+svg("M4 6h16M4 12h16M4 18h16")+"</button>");
try{document.body.classList.toggle("ux-mini",localStorage.uxMini==="1")}catch{}
$("uxSide").onclick=()=>{const m=document.body.classList.toggle("ux-mini");try{localStorage.uxMini=m?"1":"0"}catch{}};

// Magnet: tombol utama mengikuti kursor sedikit
let held=null;
document.addEventListener("pointermove",e=>{if(e.pointerType!=="mouse")return;const b=e.target.closest?.(".tab,#v2Send,#sNew");
 if(held&&held!==b)held.style.translate="";held=b;if(!b)return;const r=b.getBoundingClientRect();b.style.translate=(e.clientX-r.x-r.width/2)*.08+"px "+(e.clientY-r.y-r.height/2)*.18+"px"});

// Drag and drop antar saudara, memakai tombol naik/turun yang sudah ada
let from=null;const key=n=>q(".v2-tree-select",n).dataset.select.split(".");
const host=()=>$("v2Structure");
const same=(a,b)=>a.length===b.length&&a.slice(0,-1).join()===b.slice(0,-1).join();
document.addEventListener("dragstart",e=>{const n=e.target.closest?.("#v2Structure .v2-tree-node");if(n){from=key(n);e.dataTransfer.setData("text/plain",from.join("."))}});
const target=e=>{const n=e.target.closest?.("#v2Structure .v2-tree-node");return n&&from&&same(from,key(n))?n:null};
document.addEventListener("dragover",e=>{qa(".ux-over").forEach(x=>x.classList.remove("ux-over"));const n=target(e);if(n){e.preventDefault();n.classList.add("ux-over")}});
document.addEventListener("drop",e=>{const n=target(e);if(!n)return;e.preventDefault();const parent=from.slice(0,-1),end=Number(key(n).at(-1));let i=Number(from.at(-1));from=null;
 while(i!==end){const down=end>i,b=q("[data-"+(down?"down":"up")+'="'+[...parent,i].join(".")+'"]',host());if(!b)break;b.click();i+=down?1:-1}});
document.addEventListener("dragend",()=>{from=null;qa(".ux-over").forEach(x=>x.classList.remove("ux-over"))});

// Inline editing: klik dua kali pada komponen
let last="",at=0;
// Pohon dirender ulang tiap klik, jadi klik ganda dideteksi dari jalur dan waktu.
document.addEventListener("click",e=>{const hit=e.target.closest?.("[data-select]");if(!hit)return;const path=hit.dataset.select,twice=path===last&&e.timeStamp-at<500;last=path;at=e.timeStamp;if(!twice)return;
 const row=q('[data-select="'+path+'"]',host()),field=q('#v2Properties [data-prop="content"],#v2Properties [data-prop="label"]');if(!row||!field)return;
 const input=document.createElement("textarea");input.className="ux-edit";input.rows=field.dataset.prop==="content"?4:1;input.value=field.value;input.setAttribute("aria-label","Edit teks komponen");
 row.hidden=true;row.after(input);input.style.gridArea="main";input.focus();let done=false;
 const end=save=>{if(done)return;done=true;const value=input.value;input.remove();row.hidden=false;if(save&&value!==field.value){field.value=value;field.dispatchEvent(new Event("change",{bubbles:true}))}};
 input.onblur=()=>end(true);input.onkeydown=k=>{if(k.key==="Escape")end(false);if(k.key==="Enter"&&!k.shiftKey){k.preventDefault();end(true)}}});

// Split pane
const split=()=>{const l=q(".studio-layout");if(!l)return setTimeout(split,200);if($("uxSplit"))return;
 const h=document.createElement("div");h.id="uxSplit";h.tabIndex=0;h.setAttribute("role","separator");h.setAttribute("aria-label","Ubah lebar editor");l.children[0].after(h);
 let pct=55;try{pct=Number(localStorage.uxSplit)||55}catch{}
 const set=v=>{pct=Math.min(70,Math.max(35,v));l.style.setProperty("--split",pct+"%");try{localStorage.uxSplit=pct}catch{}};set(pct);
 h.onpointerdown=e=>{h.setPointerCapture(e.pointerId);h.onpointermove=m=>{const r=l.getBoundingClientRect();set((m.clientX-r.x)/r.width*100)};h.onpointerup=()=>h.onpointermove=null};
 h.onkeydown=e=>{if(e.key==="ArrowLeft")set(pct-3);if(e.key==="ArrowRight")set(pct+3)}};
split();paint();
})();
