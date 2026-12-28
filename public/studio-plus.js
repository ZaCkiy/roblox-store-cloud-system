// Satu tempat untuk pratinjau, riwayat, dan struktur komponen Message Studio.
(()=>{
const $=id=>document.getElementById(id);
const BTN={1:["Primary","#5865f2"],2:["Secondary","#4e5058"],3:["Success","#248046"],4:["Danger","#da373c"],5:["Link","#4e5058"]};
let messages=[],channels=[];
const real=window.fetch;
window.fetch=async(input,init)=>{const res=await real(input,init);
 if(input==="/api/studio"&&!init&&res.ok){try{const d=await res.clone().json();messages=d.messages||[];channels=d.channels||[]}catch{}}
 return res};
const chName=id=>{const c=channels.find(x=>String(x.id)===String(id));return c?c.name:null};
const when=t=>t?new Date(t).toLocaleString("id-ID",{dateStyle:"medium",timeStyle:"short"}):"tidak tercatat";
const set=(el,text)=>{if(el.textContent!==text)el.textContent=text};

// Mention Discord: <#channel> <@user> <@&role> <t:waktu>
const RE=/<(#|@&|@!?|t:)(\d+)(?::\w)?>/g;
const label=(kind,id)=>kind==="#"?"#"+(chName(id)||"-channel"):kind==="@&"?"@-role":kind==="t:"?when(id*1000):"@-user";
const mentions=root=>{
 const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),nodes=[];
 while(walker.nextNode())if(walker.currentNode.data.match(RE))nodes.push(walker.currentNode);
 for(const node of nodes){const out=document.createDocumentFragment();let last=0;
  for(const m of node.data.matchAll(RE)){const chip=document.createElement("span");chip.className="dc-mention";chip.textContent=label(m[1],m[2]);out.append(node.data.slice(last,m.index),chip);last=m.index+m[0].length}
  out.append(node.data.slice(last));node.replaceWith(out)}
};
// Urutan tombol sama dengan urutan render: anak dulu, lalu accessory.
const buttons=(n,out)=>{if(Array.isArray(n)){n.forEach(x=>buttons(x,out));return out}if(!n||Number(n.type)===25)return out;
 if(Number(n.type)===2)out.push(n);buttons(n.components||n.items||[],out);if(n.accessory)buttons(n.accessory,out);return out};
const preview=()=>{const host=$("v2Preview");mentions(host);
 let list;try{list=buttons(JSON.parse($("v2Json").value).components||[],[])}catch{return}
 [...host.querySelectorAll(".v2-button")].filter(b=>!b.closest(".v2-overflow")).forEach((b,i)=>{const n=list[i];if(!n)return;
  b.style.background=(BTN[n.style]||BTN[2])[1];b.classList.toggle("dc-link",Number(n.style)===5)})};

const history=()=>{for(const card of $("sList").querySelectorAll(".studio-history-item")){
 const m=messages.find(x=>x.id===card.querySelector("[data-del]")?.dataset.del);if(!m)continue;
 if(m.destination_type!=="user")set(card.querySelector("b"),"#"+(chName(m.channel_id)||"-channel"));
 let time=card.querySelector(".h-time");
 if(!time){time=document.createElement("div");time.className="h-time muted";card.firstElementChild.append(time)}
 const changed=m.updated_at&&(!m.created_at||m.updated_at-m.created_at>5000);
 set(time,"Dibuat: "+when(m.created_at)+(changed?" · Terakhir diperbarui: "+when(m.updated_at):""));
}};

// Mode edit: tujuan selalu sama dengan pesan asal dan dikunci.
const editing=m=>{$("editBar")?.remove();if(!m)return;
 if(m.destination_type==="user")botChatRecipient={id:m.recipient_id,username:m.recipient_id,display_name:"User"};
 else{const select=$("sCh");
  if(![...select.options].some(o=>o.value===String(m.channel_id)))select.add(new Option("#"+(chName(m.channel_id)||"channel asal · "+m.channel_id),m.channel_id));
  select.value=String(m.channel_id);select.disabled=true}
 $("sDest").disabled=true;
 const bar=document.createElement("div");bar.id="editBar";bar.innerHTML='<span></span><button type="button" class="secondary">Batal edit</button>';
 bar.firstChild.textContent=(m.message_id?"Mengedit pesan terkirim di ":"Mengedit jadwal untuk ")+(m.destination_type==="user"?"DM user "+m.recipient_id:"#"+(chName(m.channel_id)||"-channel"));
 bar.lastChild.onclick=()=>$("sNew").click();
 $("panel-studio").prepend(bar);bar.scrollIntoView({block:"nearest"});
};

const enhance=()=>{const host=$("v2Properties"),input=host.querySelector('input[data-prop="style"]');if(!input)return;
 const select=document.createElement("select");select.id=input.id;select.dataset.prop="style";select.dataset.kind="number";
 for(const [value,[name]] of Object.entries(BTN))select.add(new Option(name,value,false,value===input.value));
 input.replaceWith(select)};

document.head.insertAdjacentHTML("beforeend",`<style>
.dc-mention{background:#5865f240;color:#c9cdfb;border-radius:4px;padding:0 3px;font-weight:600}
#v2Preview .v2-button{color:#fff!important;opacity:1!important;border-radius:8px!important}.dc-link::after{content:" ↗"}
.studio-history-item{display:grid!important;grid-template-columns:minmax(0,1fr) auto;gap:10px;align-items:center}
.studio-history-item>div:first-child>div.muted:not(.h-time){display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.h-time{font-size:11px;margin-top:4px}
#editBar{display:flex;gap:10px;align-items:center;justify-content:space-between;background:#4a4458;border-radius:14px;padding:10px 14px;margin-bottom:10px}
#v2Structure .v2-tree-node{display:grid!important;grid-template-columns:minmax(0,1fr) auto;gap:6px;align-items:center;margin:4px 0 0 calc(var(--depth)*22px)!important;padding:6px 8px!important;border:1px solid #49454f;border-radius:12px;background:#2b2930}
#v2Structure .v2-tree-node:not([style*="--depth:0"]){border-left:3px solid #d0bcff}
#v2Structure .v2-tree-node.selected{outline:2px solid #d0bcff}
#v2Structure .v2-tree-select{display:block;text-align:left;background:none!important;color:inherit!important;padding:2px 4px!important;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border-radius:6px!important}
#v2Structure .v2-tree-type::after{content:" · anak";font-size:10px;font-weight:500;opacity:.6}
#v2Structure [style*="--depth:0"] .v2-tree-type::after{content:""}
#v2Structure .v2-tree-node:has(.v2-tree-add) .v2-tree-type::after{content:" · induk";opacity:1;color:#d0bcff}
#v2Structure .v2-tree-type,#v2Structure .v2-tree-label{display:block;overflow:hidden;text-overflow:ellipsis}
#v2Structure .v2-tree-actions{display:flex;background:#1c1b20;border-radius:10px;overflow:hidden}
#v2Structure .v2-icon-action{border:0!important;width:32px!important;height:32px;min-height:32px!important;padding:0!important;background:none!important;color:#e6e0e9!important;border-radius:0!important;display:grid;place-items:center}
#v2Structure .v2-icon-action:hover:not(:disabled){background:#4a4458!important}
#v2Structure .v2-icon-action:disabled{opacity:.25}#v2Structure .v2-remove{color:#ffb4ab!important}
#v2Structure .v2-icon-action svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2}
#v2Structure .v2-tree-add{grid-column:1/-1;display:flex;gap:6px}#v2Structure .v2-tree-add select{flex:1;min-width:0;padding:6px 10px!important}
/* Keep relation, component label and actions in separate grid tracks. */
#v2Structure .v2-tree-node{grid-template-columns:minmax(0,1fr) auto;grid-template-rows:auto auto;column-gap:10px;row-gap:3px;min-width:0}
#v2Structure .v2-tree-relation{grid-column:1;grid-row:1;justify-self:start;align-self:center;display:inline-flex;width:auto;min-width:48px;min-height:20px;align-items:center;justify-content:center;padding:3px 8px;line-height:1.2}
#v2Structure .v2-tree-select{grid-column:1;grid-row:2;width:100%;min-height:36px;white-space:normal;overflow-wrap:anywhere;line-height:1.35;padding:4px 6px!important}
#v2Structure .v2-tree-type,#v2Structure .v2-tree-label{white-space:normal;overflow-wrap:anywhere}
#v2Structure .v2-tree-actions{grid-column:2;grid-row:1 / span 2;align-self:center;justify-self:end;gap:2px}
#v2Structure .v2-icon-action{width:44px!important;height:44px;min-width:44px!important;min-height:44px!important}
#v2Structure .v2-tree-add{grid-column:1/-1;min-width:0;flex-wrap:wrap}
#v2Structure .v2-tree-add select{min-width:0;max-width:100%;min-height:44px}
#v2Structure .v2-tree-add button{min-height:44px;white-space:nowrap}
#v2Structure .v2-tree-select:focus-visible,#v2Structure .v2-icon-action:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media(max-width:600px){
 #v2Structure .v2-tree-node{margin-left:min(calc(var(--depth)*10px),30px)!important;padding:8px!important;column-gap:6px}
 #v2Structure .v2-tree-actions{gap:0}
 #v2Structure .v2-icon-action{width:40px!important;height:40px;min-width:40px!important;min-height:40px!important}
 #v2Structure .v2-tree-add{padding-left:0}
 #v2Structure .v2-tree-add select{flex:1 1 150px}
}
</style>`);

const start=()=>{
 if(!$("v2Preview"))return setTimeout(start,100);
 const watch=(el,fn)=>{const o=new MutationObserver(()=>{o.disconnect();fn();o.observe(el,{childList:true,subtree:true})});o.observe(el,{childList:true,subtree:true});fn()};
 watch($("v2Preview"),preview);watch($("sList"),history);watch($("v2Properties"),enhance);
 $("sList").addEventListener("click",e=>{const id=e.target.closest("[data-edit]")?.dataset.edit;if(id)editing(messages.find(m=>m.id===id))});
 for(const b of ["sNew","sNewBottom"])$(b)?.addEventListener("click",()=>editing(null));
 // Setelah kirim berhasil studio.js mereset form; lepaskan mode edit.
 new MutationObserver(()=>{if(/berhasil/.test($("notice").textContent))editing(null)}).observe($("notice"),{childList:true});
};
start();
})();
