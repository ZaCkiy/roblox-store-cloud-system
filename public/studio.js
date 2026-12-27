(()=> {
"use strict";
const $=id=>document.getElementById(id);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const V2=32768;
let messages=[],editing=null,channels=[],components=[];
const notice=t=>{const n=$("notice");if(n)n.textContent=t};
const parsePayload=raw=>{
 let p=raw;
 if(typeof p==="string"){
  const source=p.trim().replace(/^\x60{3}(?:json)?\s*/i,"").replace(/\s*\x60{3}$/,"");
  p=JSON.parse(source);
 }
 if(p&&typeof p==="object"&&!Array.isArray(p)&&p.message&&typeof p.message==="object"&&!p.components)p=p.message;
 if(p&&typeof p==="object"&&!Array.isArray(p)&&p.payload&&typeof p.payload==="object"&&!p.components)p=p.payload;
 if(Array.isArray(p))p={flags:V2,components:p};
 if(!p||typeof p!=="object"||!Array.isArray(p.components))throw Error("JSON harus berisi array components.");
 if(p.content!=null||p.embeds!=null)throw Error("Components V2 tidak dapat dicampur dengan content atau embeds legacy.");
 p.flags=Number(p.flags??V2);
 if(!Number.isInteger(p.flags)||(p.flags&V2)!==V2)throw Error("Message flag 32768 wajib aktif.");
 let count=0,chars=0;
 const walk=nodes=>{
  if(!Array.isArray(nodes))throw Error("Daftar child components harus berupa array.");
  nodes.forEach(x=>{
   if(!x||typeof x!=="object"||Array.isArray(x)||!Number.isInteger(Number(x.type)))throw Error("Component harus memiliki type angka.");
   const type=Number(x.type);count++;
   if(type===10)chars+=String(x.content||"").length;
   if(type===24){
    if(!Array.isArray(x.items)||x.items.length<1||x.items.length>10)throw Error("Collapsible harus memiliki 1 sampai 10 items.");
    x.items.forEach(item=>{
     if(!item||typeof item!=="object"||Array.isArray(item))throw Error("Collapsible item harus berupa object.");
     if(typeof item.label!=="string"||item.label.length<1||item.label.length>100)throw Error("Label Collapsible item harus 1 sampai 100 karakter.");
     if(item.description!=null&&(typeof item.description!=="string"||item.description.length>100))throw Error("Deskripsi Collapsible item maksimal 100 karakter.");
     if(item.expanded!=null&&typeof item.expanded!=="boolean")throw Error("expanded pada Collapsible item harus boolean.");
     if(!Array.isArray(item.components)||!item.components.length)throw Error("Collapsible item harus memiliki child components.");
     walk(item.components);
    });
    return;
   }
   if(type===25){
    if(!Array.isArray(x.groups)||x.groups.length<1||x.groups.length>8)throw Error("Overflow Menu harus memiliki 1 sampai 8 groups.");
    let menuItems=0;
    x.groups.forEach(group=>{
     if(!group||typeof group!=="object"||Array.isArray(group))throw Error("Overflow Menu group harus berupa object.");
     if(group.label!=null&&(typeof group.label!=="string"||group.label.length>80))throw Error("Label Overflow Menu group maksimal 80 karakter.");
     if(!Array.isArray(group.components)||!group.components.length)throw Error("Overflow Menu group harus memiliki Menu Action Items.");
     menuItems+=group.components.length;
     if(group.components.some(item=>Number(item?.type)!==26))throw Error("Overflow Menu group hanya boleh berisi Menu Action Item (type 26).");
     walk(group.components);
    });
    if(menuItems>8)throw Error("Overflow Menu maksimal 8 Menu Action Items.");
    return;
   }
   if(type===12){
    if(!Array.isArray(x.items)||x.items.length<1||x.items.length>10)throw Error("Media Gallery harus memiliki 1 sampai 10 items.");
    return;
   }
   if(Array.isArray(x.components))walk(x.components);
   if(x.accessory&&typeof x.accessory==="object")walk([x.accessory]);
  });
 };
 walk(p.components);
 if(count>40)throw Error("Maksimal 40 components termasuk Overflow Menu dan Menu Action Item.");
 if(chars>4000)throw Error("Total Text Display maksimal 4.000 karakter.");
 return {flags:p.flags,components:p.components,allowed_mentions:p.allowed_mentions||{parse:[]}};
};

const renderInlineMarkdown=value=>{
 let html=esc(String(value??""));
 html=html.replace(/\x60([^\x60]+)\x60/g,"<code>$1</code>");
 html=html.replace(/\*\*(.+?)\*\*/g,"<strong>$1</strong>");
 html=html.replace(/__(.+?)__/g,"<u>$1</u>");
 html=html.replace(/~~(.+?)~~/g,"<s>$1</s>");
 html=html.replace(/\*(.+?)\*/g,"<em>$1</em>");
 html=html.replace(/\|\|(.+?)\|\|/g,"<span class=\"v2-spoiler\">$1</span>");
 return html;
};
const renderDiscordText=value=>{
 const normalized=String(value??"").replace(/\\r\\n/g,"\n").replace(/\\n/g,"\n").replace(/\r\n?/g,"\n").replace(/<#(\d{15,22})>/g,(_,id)=>{const channel=channels.find(c=>String(c.id)===id);return channel?"#"+channel.name:"#channel-"+id.slice(-4)});
 const lines=normalized.split("\n"),out=[];
 let listType=null,listItems=[];
 const flushList=()=>{if(!listType)return;out.push("<"+listType+">"+listItems.map(item=>"<li>"+renderInlineMarkdown(item)+"</li>").join("")+"</"+listType+">");listType=null;listItems=[]};
 for(const line of lines){
  const heading=line.match(/^(#{1,3})\s+(.+)$/);
  const bullet=line.match(/^\s*[-*+]\s+(.+)$/);
  const numbered=line.match(/^\s*\d+[.)]\s+(.+)$/);
  if(bullet||numbered){const next=bullet?"ul":"ol";if(listType!==next){flushList();listType=next}listItems.push((bullet||numbered)[1]);continue}
  flushList();
  if(!line.trim()){out.push('<div class="v2-md-spacer" aria-hidden="true"></div>');continue}
  if(heading){const level=heading[1].length;out.push("<h"+level+" class=\"v2-md-heading v2-md-h"+level+"\">"+renderInlineMarkdown(heading[2])+"</h"+level+">");continue}
  if(/^>\s?/.test(line)){out.push('<blockquote class="v2-md-quote">'+renderInlineMarkdown(line.replace(/^>\s?/,""))+"</blockquote>");continue}
  out.push("<p>"+renderInlineMarkdown(line)+"</p>");
 }
 flushList();
 return out.join("");
};
const safePreviewHttpUrl=value=>{
 try{
  const url=new URL(String(value??"").trim());
  if(!["http:","https:"].includes(url.protocol)||!url.hostname||url.username||url.password)return null;
  return url.href;
 }catch{return null}
};
const renderButton=n=>{
 const style=Number(n.style||1),styleName=({1:"primary",2:"secondary",3:"success",4:"danger",5:"link",6:"premium"})[style]||"secondary";
 const emoji=n.emoji?(n.emoji.id?'<img class="v2-button-emoji" src="https://cdn.discordapp.com/emojis/'+esc(n.emoji.id)+'.'+(n.emoji.animated?'gif':'png')+'?size=32" alt="">':esc(n.emoji.name||"")):"";
 const label=renderInlineMarkdown(n.label||"Button");
 const previewUrl=style===5?safePreviewHttpUrl(n.url):null;
 if(style===5&&previewUrl)return '<a class="v2-button style-'+styleName+'" href="'+esc(previewUrl)+'" target="_blank" rel="noopener noreferrer">'+emoji+label+'<svg class="v2-button-external" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3h8v8M13 3 6 10M11 9v4H3V5h4"/></svg></a>';
 return '<button type="button" class="v2-button style-'+styleName+'" disabled aria-disabled="true"'+(style===5?' title="URL tidak valid, gunakan http:// atau https://"':'')+'>'+emoji+label+'</button>';
};
const renderNode=n=>{
 if(!n||typeof n!=="object")return "";
 const children=Array.isArray(n.components)?n.components.map(renderNode).join(""):"";
 switch(Number(n.type)){
  case 17:return '<div class="v2-container" style="'+(n.accent_color?'border-left:4px solid #'+Number(n.accent_color).toString(16):'')+'">'+children+'</div>';
  case 10:return '<div class="v2-text">'+renderDiscordText(n.content||"")+'</div>';
  case 14:return '<hr class="v2-separator">';
  case 9:return '<div class="v2-section">'+children+(n.accessory?renderNode(n.accessory):"")+'</div>';
  case 1:return '<div class="v2-actions">'+children+'</div>';
  case 2:return renderButton(n);
  case 11:return '<div class="v2-thumbnail size-'+Number(n.size||0)+'">'+(n.media?.url?'<img src="'+esc(n.media.url)+'" alt="'+esc(n.description||"")+'">':'Thumbnail')+'</div>';
  case 12:return '<div class="v2-gallery">'+(n.items||[]).map(i=>'<figure class="v2-gallery-item '+(i.spoiler?'is-spoiler':'')+'">'+(i.media?.url?'<img loading="lazy" src="'+esc(i.media.url)+'" alt="'+esc(i.description||"Media Gallery item")+'">':'<div class="v2-gallery-empty">Image belum ditambahkan</div>')+(i.spoiler?'<span class="v2-gallery-spoiler">SPOILER</span>':'')+'</figure>').join("")+'</div>';
  case 13:return '<div class="v2-file">▧ '+esc(n.file?.url||"Attachment")+'</div>';
  case 24:return '<div class="v2-collapse">'+(n.items||[]).map(item=>'<details '+(item.expanded?'open':'')+'><summary>'+esc(item.label||"Details")+'</summary>'+(item.description?'<p class="muted">'+esc(item.description)+'</p>':'')+(Array.isArray(item.components)?item.components.map(renderNode).join(''):'')+'</details>').join('')+'</div>';
  case 25:return '<div class="v2-overflow"><button class="v2-button" disabled>⋯ '+esc(n.placeholder||"More options")+'</button>'+(Array.isArray(n.groups)?n.groups.map(g=>'<div class="v2-overflow-group">'+(g.label?'<small>'+esc(g.label)+'</small>':'')+(Array.isArray(g.components)?g.components.map(renderNode).join(''):'')+'</div>').join(''):'')+'</div>';
  case 18:return '<div class="v2-unknown">User Select · '+esc(n.placeholder||"Select user")+'</div>';
  case 19:return '<div class="v2-unknown">Role Select · '+esc(n.placeholder||"Select role")+'</div>';
  case 20:return '<div class="v2-unknown">Mentionable Select · '+esc(n.placeholder||"Select mentionable")+'</div>';
  case 21:return '<div class="v2-unknown">Channel Select · '+esc(n.placeholder||"Select channel")+'</div>';
  case 22:return '<div class="v2-unknown">Section accessory</div>';
  case 23:return '<div class="v2-unknown">Text Input · '+esc(n.label||"Input")+'</div>';
  case 3:return '<div class="v2-select">▾ '+esc(n.placeholder||"Pilih opsi")+'<small>'+(n.options||[]).map(o=>esc(o.label||o.value)).join(" · ")+'</small></div>';
  case 5:return '<div class="v2-select">▾ '+esc(n.placeholder||"Pilih user")+'</div>';
  case 6:return '<div class="v2-select">▾ '+esc(n.placeholder||"Pilih role")+'</div>';
  case 7:return '<div class="v2-select">▾ '+esc(n.placeholder||"Pilih mentionable")+'</div>';
  case 8:return '<div class="v2-select">▾ '+esc(n.placeholder||"Pilih channel")+'</div>';
  case 26:return '<div class="v2-menu-action">'+esc(n.label||n.title||"Menu Action")+(n.description?'<small>'+esc(n.description)+'</small>':'')+'</div>';
  default:return '<div class="v2-unknown">Component type '+esc(n.type)+'</div>';
 }
};
const preview=()=>{
 let payload;try{payload=parsePayload($("v2Json").value);$("v2Validation").textContent="JSON terbaca · Flag 32768 · "+payload.components.length+" komponen tingkat atas";$("v2Validation").className="status good"}
 catch(e){$("v2Validation").textContent=e.message;$("v2Validation").className="status error";$("v2Preview").innerHTML='<div class="muted">Perbaiki JSON untuk melihat preview.</div>';return}
 $("v2Preview").innerHTML=payload.components.map(renderNode).join("");
 $("v2Send").textContent=editing?"Update":"Kirim pesan";
};
const setPayload=p=>{$("v2Json").value=JSON.stringify(parsePayload(p),null,2);renderStructure();preview()};
let selectedPath=[];
const childList=n=>Number(n?.type)===24?(Array.isArray(n.items)?n.items:null):Number(n?.type)===25?(Array.isArray(n.groups)?n.groups:null):Array.isArray(n?.components)?n.components:null;
const nodeAt=(path,root)=>{let list=root||parsePayload($("v2Json").value).components,node=null;for(const i of path){node=list?.[i];if(!node)return null;list=childList(node)}return node};
const listAt=(root,path)=>{let list=root;for(const i of path.slice(0,-1)){const node=list?.[i];list=childList(node);if(!list)throw Error("Jalur komponen tidak valid.")}return list};
const updateTree=fn=>{const p=parsePayload($("v2Json").value);fn(p);$("v2Json").value=JSON.stringify(p,null,2);renderStructure();preview()};
const componentName=n=>n?.type==null?(n?.expanded!==undefined||n?.description!==undefined||(Array.isArray(n?.components)&&n.components.some(child=>Number(child?.type)!==26))?"Collapsible Item":"Overflow Group"):({1:"Action Row",2:"Button",3:"String Select",5:"User Select",6:"Role Select",7:"Mentionable Select",8:"Channel Select",9:"Section",10:"Text Display",11:"Thumbnail",12:"Media Gallery",13:"File",14:"Separator",17:"Container",24:"Collapsible",25:"Overflow Menu",26:"Menu Action Item"}[n.type]||"Component "+n.type);
const childTypesFor=n=>{
 if(Number(n?.type)===17)return ["text","section","separator","gallery","actionRow","file","collapsible"];
 if(Number(n?.type)===9)return ["text"];
 if(Number(n?.type)===1)return ["button","overflow","stringSelect","userSelect","roleSelect","mentionableSelect","channelSelect"];
 if(Number(n?.type)===24)return ["item"];
 if(Number(n?.type)===25)return ["group"];
 if(n?.type==null&&Array.isArray(n?.components))return componentName(n)==="Overflow Group"?["menuAction"]:["text","section","separator","gallery","actionRow","file"];
 return [];
};
const defaultNode=type=>{
 const id="dc_"+Math.random().toString(36).slice(2,9);
 if(type==="text")return {type:10,content:"Tulis isi pesan di sini."};
 if(type==="separator")return {type:14,divider:true,spacing:1};
 if(type==="container")return {type:17,accent_color:5793266,components:[{type:10,content:"**Judul Container**\nIsi container."}]};
 if(type==="section")return {type:9,components:[{type:10,content:"Isi section."}],accessory:{type:11,media:{url:"https://cdn.discordapp.com/embed/avatars/0.png"},description:"Thumbnail",size:0}};
 if(type==="actionRow")return {type:1,components:[{type:2,style:1,label:"Tombol",custom_id:id}]};
 if(type==="button")return {type:2,style:5,label:"Buka tautan",url:"https://example.com"};
 if(type==="gallery")return {type:12,items:[{media:{url:"https://cdn.discordapp.com/embed/avatars/0.png"},description:"Contoh gambar"}]};
 if(type==="file")return {type:13,file:{url:"https://example.com/file.png"},name:"file.png"};
 if(type==="collapsible")return {type:24,items:[{label:"Detail",expanded:true,components:[{type:10,content:"Konten yang dapat dibuka."}]}]};
 if(type==="overflow")return {type:25,groups:[{label:"Tindakan",components:[{type:26,style:1,label:"Contoh tindakan",custom_id:id}]}]};
 if(type==="stringSelect")return {type:3,custom_id:id,placeholder:"Pilih opsi",options:[{label:"Pilihan 1",value:"option_1"},{label:"Pilihan 2",value:"option_2"}]};
 if(["userSelect","roleSelect","mentionableSelect","channelSelect"].includes(type))return {type:({userSelect:5,roleSelect:6,mentionableSelect:7,channelSelect:8})[type],custom_id:id,placeholder:"Pilih "+type.replace("Select","").toLowerCase()};
 if(type==="menuAction")return {type:26,style:1,label:"Tindakan baru",custom_id:id};
 return null;
};
const nodeIn=(root,path)=>{let list=root,node=null;for(const i of path){node=list?.[i];if(!node)return null;list=childList(node)}return node};
const addComponent=(type,parentPath=null)=>{
 const p=parsePayload($("v2Json").value||'{"flags":32768,"components":[]}');
 let list=p.components;
 if(parentPath){
  const parent=nodeIn(p.components,parentPath);
  if(!parent)throw Error("Pilih parent yang valid terlebih dahulu.");
  if(type==="item"){
   if(Number(parent.type)!==24)throw Error("Item hanya dapat ditambahkan ke Collapsible.");
   if(parent.items.length>=10)throw Error("Collapsible maksimal 10 item.");
   parent.items.push({label:"Item baru",expanded:false,components:[{type:10,content:"Konten item baru."}]});
   selectedPath=parentPath.concat(parent.items.length-1);setPayload(p);return;
  }
  if(type==="group"){
   if(Number(parent.type)!==25)throw Error("Grup hanya dapat ditambahkan ke Overflow Menu.");
   if(parent.groups.length>=8)throw Error("Overflow Menu maksimal 8 grup.");
   parent.groups.push({label:"Grup baru",components:[defaultNode("menuAction")]});
   selectedPath=parentPath.concat(parent.groups.length-1);setPayload(p);return;
  }
  if(!Array.isArray(parent.components))throw Error("Komponen ini tidak menerima child.");
  if(Number(parent.type)===17&&parent.components.length>=10)throw Error("Container maksimal 10 komponen.");
  if(Number(parent.type)===9&&parent.components.length>=3)throw Error("Section maksimal 3 Text Display.");
  if(Number(parent.type)===1){
   const selectTypes=[3,5,6,7,8],current=parent.components.map(x=>Number(x.type)),next=Number(defaultNode(type)?.type);
   if(selectTypes.includes(next)&&(current.length>0))throw Error("Action Row hanya dapat berisi satu Select Menu.");
   if(!selectTypes.includes(next)&&current.some(x=>selectTypes.includes(x)))throw Error("Select Menu tidak dapat digabung dengan Button atau Overflow Menu.");
   if(parent.components.length>=5)throw Error("Action Row maksimal 5 Button dan Overflow Menu.");
  }
  if(componentName(parent)==="Overflow Group"){
   const menu=nodeIn(p.components,parentPath.slice(0,-1));
   const total=(menu?.groups||[]).reduce((sum,g)=>sum+(g.components||[]).length,0);
   if(total>=8)throw Error("Overflow Menu maksimal 8 Menu Action Item.");
   if(parent.components.length>=8)throw Error("Satu grup maksimal 8 Menu Action Item.");
  }
  list=parent.components;
 }
 let node=defaultNode(type);
 if(!node)throw Error("Jenis komponen belum didukung.");
 if(["button","overflow","stringSelect","userSelect","roleSelect","mentionableSelect","channelSelect"].includes(type)&&!parentPath)node={type:1,components:[node]};
 list.push(node);
 selectedPath=parentPath?parentPath.concat(list.length-1):[list.length-1];
 setPayload(p);
};
const renderProperties=()=>{
 const host=$("v2Properties");if(!host)return;
 let n;try{n=nodeAt(selectedPath)}catch{}
 if(!n){host.innerHTML='<p class="muted">Pilih komponen pada Message Structure untuk mengedit propertinya.</p>';return}
 const heading='<div class="v2-properties-heading"><div><h4>'+esc(componentName(n))+'</h4><p class="muted">Edit properti komponen yang dipilih. Perubahan langsung tersinkron ke preview dan JSON.</p></div><span class="badge info">type '+esc(n.type??"wrapper")+'</span></div>';
 if(Number(n.type)===2||Number(n.type)===26){
  const menuAction=Number(n.type)===26,style=Number(n.style??1),styles=menuAction?[[1,"Primary"],[2,"Secondary"],[3,"Link"]]:[[1,"Primary"],[2,"Secondary"],[3,"Success"],[4,"Danger"],[5,"Link"],[6,"Premium"]];
  const field=(key,label,value,type="text",hint="")=>'<div class="v2-property-row"><label class="label" for="v2-prop-'+key+'">'+label+'</label><input id="v2-prop-'+key+'" type="'+type+'" data-prop="'+key+'" data-kind="string" value="'+esc(String(value??""))+'">'+(hint?'<small class="muted">'+hint+'</small>':'')+'</div>';
  const styleSelect='<div class="v2-property-row"><label class="label" for="v2-prop-style">Button style</label><select id="v2-prop-style" data-prop="style" data-kind="number">'+styles.map(([value,label])=>'<option value="'+value+'" '+(style===value?'selected':'')+'>'+value+' · '+label+'</option>').join("")+'</select></div>';
  host.innerHTML=heading+field("label","Label",n.label||"")+styleSelect+(style===(menuAction?3:5)?field("url","URL",n.url||"","url","Wajib diawali https:// atau http://. Teks pencarian atau kata kunci bukan URL."):style===(menuAction?0:6)?field("sku_id","Discord SKU ID",n.sku_id||""):field("custom_id","Action ID",n.custom_id||"","text","ID unik 1-100 karakter. Tombol action membutuhkan handler interaction yang sesuai."))+(n.emoji?'<div class="v2-property-row"><label class="label">Emoji (JSON)</label><textarea data-prop="emoji" data-kind="json" rows="3">'+esc(JSON.stringify(n.emoji,null,2))+'</textarea></div>':'');
  return;
 }
 if(Number(n.type)===12){
  const items=Array.isArray(n.items)?n.items:[];
  host.innerHTML=heading+'<div class="v2-gallery-editor"><div class="v2-gallery-editor-head"><b>Images</b><span class="muted">'+items.length+' / 10</span></div>'+items.map((item,index)=>'<article class="v2-gallery-edit-item"><div class="v2-gallery-edit-top"><b>Image '+(index+1)+'</b><button type="button" class="danger" data-gallery-remove="'+index+'" aria-label="Hapus gambar">Hapus</button></div>'+(item.media?.url?'<img class="v2-gallery-thumb" loading="lazy" src="'+esc(item.media.url)+'" alt="'+esc(item.description||"Preview gambar")+'">':'<div class="v2-gallery-empty">Belum ada gambar</div>')+'<label class="label">Image URL</label><input type="url" data-gallery-url="'+index+'" value="'+esc(item.media?.url||"")+'" placeholder="https://example.com/image.png"><label class="label">Upload image</label><input type="file" data-gallery-file="'+index+'" accept="image/png,image/jpeg,image/webp,image/gif"><label class="label">Description (Alt Text)</label><input type="text" maxlength="1024" data-gallery-alt="'+index+'" value="'+esc(item.description||"")+'" placeholder="Deskripsi gambar"><label class="check"><input type="checkbox" data-gallery-spoiler="'+index+'" '+(item.spoiler?'checked':'')+'><span>Spoiler</span></label></article>').join("")+'<button type="button" class="secondary" data-gallery-add '+(items.length>=10?'disabled':'')+'>＋ Add Image</button><p class="muted">Format PNG, JPG, WEBP, GIF. Maksimal 4 MB per gambar. Upload disimpan di Cloudflare D1 dan URL-nya dapat dipakai kembali.</p></div>';
  return;
 }
 const fields=Object.entries(n).filter(([k])=>!["type","components","items","groups","attachments"].includes(k));
 const controls=fields.map(([k,v])=>{
  const id="v2-prop-"+k,label='<label class="label" for="'+esc(id)+'">'+esc(k.replace(/_/g," "))+'</label>',complex=v!==null&&typeof v==="object";
  if(typeof v==="boolean")return '<div class="v2-property-row">'+label+'<label class="check"><input id="'+esc(id)+'" type="checkbox" data-prop="'+esc(k)+'" data-kind="boolean" '+(v?'checked':'')+'><span>'+(v?'Aktif':'Nonaktif')+'</span></label></div>';
  if(k==="accent_color")return '<div class="v2-property-row">'+label+'<input id="'+esc(id)+'" type="color" data-prop="'+esc(k)+'" data-kind="color" value="#'+Number(v??5793266).toString(16).padStart(6,"0")+'"></div>';
  if(complex)return '<div class="v2-property-row">'+label+'<textarea id="'+esc(id)+'" data-prop="'+esc(k)+'" data-kind="json" rows="4" spellcheck="false">'+esc(JSON.stringify(v,null,2))+'</textarea></div>';
  if(k==="content"||k==="description")return '<div class="v2-property-row">'+label+'<textarea id="'+esc(id)+'" data-prop="'+esc(k)+'" data-kind="string" rows="'+(k==="content"?5:2)+'">'+esc(String(v??""))+'</textarea></div>';
  const inputType=typeof v==="number"?"number":k==="url"?"url":"text";
  return '<div class="v2-property-row">'+label+'<input id="'+esc(id)+'" type="'+inputType+'" data-prop="'+esc(k)+'" data-kind="'+typeof v+'" value="'+esc(String(v??""))+'"></div>';
 }).join("");
 host.innerHTML=heading+(controls||'<p class="muted">Wrapper ini tidak memiliki properti tambahan.</p>');
};
const renderStructure=()=>{
 const host=$("v2Structure");if(!host)return;
 let p;try{p=parsePayload($("v2Json").value)}catch{host.innerHTML='<p class="muted">JSON belum valid. Perbaiki atau import ulang.</p>';return}
 const render=(nodes,path=[])=>nodes.map((n,i)=>{
   const at=[...path,i],pathKey=at.join("."),active=JSON.stringify(at)===JSON.stringify(selectedPath),label=n.content||n.label||n.placeholder||n.name||componentName(n),types=childTypesFor(n),children=childList(n),hasChildren=Array.isArray(children)&&children.length>0;
   const relation=path.length?"CHILD":"ROOT";
   const addControl=types.length?'<div class="v2-tree-add"><select aria-label="Jenis child untuk '+esc(componentName(n))+'" data-add-type="'+pathKey+'">'+types.map(t=>'<option value="'+t+'">'+({item:"Collapsible Item",group:"Overflow Group",text:"Text Display",section:"Section",separator:"Separator",gallery:"Media Gallery",actionRow:"Action Row",file:"File",collapsible:"Collapsible",button:"Button",overflow:"Overflow Menu",stringSelect:"String Select",userSelect:"User Select",roleSelect:"Role Select",mentionableSelect:"Mentionable Select",channelSelect:"Channel Select",menuAction:"Menu Action Item"}[t]||t)+'</option>').join("")+'</select><button type="button" data-add="'+pathKey+'" aria-label="Tambah child ke '+esc(componentName(n))+'">+ Tambah child</button></div>':'';
   const row='<div class="v2-tree-node '+(active?'selected':'')+'" style="--depth:'+path.length+'"><span class="v2-tree-relation">'+relation+'</span><button type="button" class="v2-tree-select" data-select="'+pathKey+'" aria-pressed="'+(active?'true':'false')+'"><span class="v2-tree-type">'+esc(componentName(n))+(hasChildren?' · Parent':'')+'</span><span class="v2-tree-label">'+esc(String(label).slice(0,90))+'</span></button><div class="v2-tree-actions"><button type="button" class="v2-icon-action v2-move-up" data-up="'+pathKey+'" title="Pindahkan ke atas" aria-label="Pindahkan '+esc(componentName(n))+' ke atas" '+(i===0?'disabled':'')+'><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 14 6-6 6 6"/></svg></button><button type="button" class="v2-icon-action v2-move-down" data-down="'+pathKey+'" title="Pindahkan ke bawah" aria-label="Pindahkan '+esc(componentName(n))+' ke bawah" '+(i===nodes.length-1?'disabled':'')+'><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 10 6 6 6-6"/></svg></button><button type="button" class="v2-icon-action v2-remove" data-remove="'+pathKey+'" title="Hapus komponen" aria-label="Hapus '+esc(componentName(n))+'"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13M10 11v5m4-5v5"/></svg></button></div>'+addControl+'</div>';
   return '<div class="v2-tree-branch">'+row+(hasChildren?'<div class="v2-tree-children"><div class="v2-tree-child-caption">Child components · '+children.length+'</div>'+render(children,at)+'</div>':'')+'</div>';
  }).join("");
  host.innerHTML=render(p.components)||'<p class="muted">Belum ada komponen. Tambahkan komponen atau import JSON.</p>';
  renderProperties();
};
const api=async body=>{const r=await fetch("/api/studio",body?{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}:undefined);const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||"Request gagal ("+r.status+")");return d};
const historyText=m=>{
 if(m.content)return m.content;
 try{
  const payload=JSON.parse(m.payload_json||"{}"),parts=[];
  const walk=nodes=>(nodes||[]).forEach(node=>{
   if(Number(node?.type)===10&&node.content)parts.push(String(node.content));
   if(Array.isArray(node?.components))walk(node.components);
   if(Array.isArray(node?.items))node.items.forEach(item=>walk(item.components));
   if(Array.isArray(node?.groups))node.groups.forEach(group=>walk(group.components));
   if(node?.accessory)walk([node.accessory]);
  });
  walk(payload.components);
  return parts.join(" · ").slice(0,240)||"Components V2 message";
 }catch{return "Components V2 message"}
};
const refresh=async()=>{
 const d=await api();messages=d.messages||[];channels=d.channels||[];
 const keep=$("sCh").value;
 if(window.DCStoreChannelSelect) window.DCStoreChannelSelect.render($("sCh"),channels,keep,"Pilih channel Discord");
 else {
  $("sCh").innerHTML='<option value="">Pilih channel Discord</option>'+channels.map(c=>'<option value="'+esc(c.id)+'">'+esc((c.guildName?c.guildName+" · ":"")+"#"+c.name)+'</option>').join("");
  $("sCh").value=channels.some(c=>String(c.id)===String(keep))?keep:"";
 }
  const dateLabel=value=>value?new Intl.DateTimeFormat("id-ID",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Jakarta"}).format(new Date(Number(value))):"Tanggal tidak tersedia";
  const historyChannel=m=>{const found=channels.find(c=>String(c.id)===String(m.channel_id));return found?"#"+found.name:m.channel_id?"#channel-"+String(m.channel_id).slice(-4):"Channel belum dipilih"};
  $("sList").innerHTML=messages.map(m=>{
   const created=Number(m.created_at||m.updated_at),updated=Number(m.updated_at),isUpdated=updated>created;
   const destination=m.destination_type==="user"?"DM · "+(m.recipient_id?"User "+String(m.recipient_id).slice(-4):"Penerima"):historyChannel(m);
   const status=m.error?'<span class="studio-history-status error">Gagal · '+esc(m.error)+'</span>':m.message_id?'<span class="studio-history-status success">Terkirim</span>':m.next_at?'<span class="studio-history-status scheduled">Terjadwal</span>':'<span class="studio-history-status draft">Draft</span>';
   return '<article class="studio-history-item" data-history-id="'+esc(m.id)+'"><div class="studio-history-main"><div class="studio-history-heading"><b>'+esc(destination)+'</b>'+status+'</div><div class="studio-history-content">'+esc(historyText(m))+'</div><div class="studio-history-dates"><span>Dibuat · '+esc(dateLabel(created))+'</span>'+(isUpdated?'<span>Diperbarui · '+esc(dateLabel(updated))+'</span>':'')+'</div></div><div class="studio-history-actions"><button type="button" class="secondary" data-edit="'+esc(m.id)+'"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 16.5-.8 4.3 4.3-.8L19 8.5 15.5 5 4 16.5ZM13.8 6.7l3.5 3.5"/></svg><span>Edit</span></button><button type="button" class="danger" data-del="'+esc(m.id)+'"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13M10 11v5m4-5v5"/></svg><span>Hapus</span></button></div></article>';
  }).join("")||'<p class="muted">Belum ada pesan.</p>';
  preview();
};
const reset=()=>{editing=null;components=[];selectedPath=[0];$("v2Send").textContent="Kirim pesan";$("sDest").disabled=false;$("sCh").disabled=false;$("sRep").disabled=false;$("sAt").disabled=false;$("v2Json").value=JSON.stringify({flags:V2,components:[{type:10,content:"**Pesan baru DC STORE**"}]},null,2);$("sDest").value="channel";$("destinationChannel").classList.remove("hidden");$("destinationUser").classList.add("hidden");$("sCh").disabled=false;$("sAt").value="";$("sRep").value="0";renderStructure();preview()};
const send=async()=>{
 let payload;try{payload=parsePayload($("v2Json").value)}catch(e){notice(e.message);return}
 const dest=$("sDest").value,recipient=botChatRecipient;
 if(dest==="user"&&!recipient&&!editing){notice("Cari dan pilih penerima Discord terlebih dahulu.");return}
 const channel=$("sCh").value;if(dest==="channel"&&!channel){notice("Pilih channel tujuan.");return}
 if(dest==="user"&&$("sAt").value){notice("Penjadwalan DM belum didukung. Kosongkan waktu kirim.");return}
 const at=$("sAt").value?new Date($("sAt").value).getTime():null;
  const target=editing?(dest==="user"?"DM penerima sebelumnya":$("sCh").selectedOptions[0]?.textContent||"channel sebelumnya"):(dest==="user"?(recipient.display_name+" (@"+recipient.username+")"):$("sCh").selectedOptions[0]?.textContent);
 if(!confirm((editing?"Perbarui":"Kirim")+(dest==="user"?" DM ke ":" pesan ke ")+target+"?"))return;
 const b=$("v2Send");b.disabled=true;b.textContent="Mengirim...";
 try{
   const result=await api({id:editing,destination_type:dest,channel_id:channel,recipient_id:dest==="user"?(recipient?.id||""):"",payload,next_at:at,repeat_min:Number($("sRep").value)});
   notice(result.action==="updated"?"Pesan Discord berhasil diperbarui di tempat semula. Message ID: "+result.message_id:"Pesan Discord berhasil dikirim. Message ID: "+result.message_id);
   reset();await refresh()
  }
 catch(e){notice(e.message)}
 finally{b.disabled=false;preview()}
};
const botPanel=$("panel-botChat"),botCard=botPanel?.querySelector(".card");
const nav=document.querySelector('[data-tab="botChat"]');if(nav){nav.dataset.tab="studio";nav.textContent="✎ Pesan";nav.setAttribute("onclick","tab('studio')")}
document.querySelector("#app").insertAdjacentHTML("beforeend",`
<section id="panel-studio" class="hidden">
 <div class="studio-toolbar card"><div><h2>Message Studio</h2><p class="muted">Buat, import, edit, dan kirim pesan Discord Components V2.</p></div><button class="secondary" id="sNew">Pesan Baru</button></div>
 <div class="studio-layout">
  <div class="card studio-editor">
   <label class="label" for="sDest">Kirim ke</label><select id="sDest"><option value="channel">Saluran Discord</option><option value="user">User / Direct Message</option></select>
   <div id="destinationChannel"><label class="label" for="sCh">Saluran tujuan</label><select id="sCh" data-discord-channel data-channel-status="studioChannelStatus"></select><small id="studioChannelStatus" class="muted" role="status" aria-live="polite">Channel dari Guild aktif.</small></div>
   <div id="destinationUser" class="hidden"><div id="botChatMount"></div></div>
   <div class="studio-section-heading"><div><h3>✎ Editor Components V2</h3><p class="muted">Tambahkan komponen atau edit struktur JSON secara langsung.</p></div><button class="secondary" id="toggleImport">Import JSON</button></div>
   <div id="importPanel" class="import-panel hidden"><label class="label" for="importJson">Paste JSON dari BuildCompose atau Discord</label><textarea id="importJson" rows="8" spellcheck="false" placeholder='{"flags":32768,"components":[{"type":10,"content":"Hello"}]}'></textarea><div class="row"><button id="applyImport">Terapkan JSON</button><button class="secondary" id="closeImport">Tutup</button></div></div>
   <label class="label" for="addV2Type">Tambah komponen</label><div class="row"><select id="addV2Type"><option value="text">Text Display</option><option value="container">Container</option><option value="section">Section + Thumbnail</option><option value="separator">Separator</option><option value="button">Action Row + Link Button</option><option value="gallery">Media Gallery</option><option value="file">File</option><option value="collapsible">Collapsible</option><option value="overflow">Overflow Menu</option><option value="actionRow">Action Row</option><option value="stringSelect">String Select (Action Row)</option></select><button id="addV2">Tambah</button></div>
   <h4 class="label">Message Structure · Komponen</h4><div id="v2Structure" class="v2-structure" aria-label="Struktur komponen pesan"></div><div id="v2Properties" class="v2-properties"></div><details class="v2-json-advanced"><summary>Edit JSON lanjutan</summary><label class="label" for="v2Json">Raw Components V2 JSON</label><textarea id="v2Json" rows="14" spellcheck="false" class="json-editor"></textarea></details><div id="v2Validation" class="status" aria-live="polite"></div>
   <div class="grid studio-schedule"><div><label class="label" for="sAt">Waktu kirim</label><input id="sAt" type="datetime-local"></div><div><label class="label" for="sRep">Pengulangan</label><select id="sRep"><option value="0">Tidak</option><option value="60">Setiap jam</option><option value="1440">Setiap hari</option><option value="10080">Setiap minggu</option></select></div></div>
   <div class="row studio-actions"><button id="v2Send">Kirim pesan</button><button class="secondary" id="sNewBottom">Pesan baru</button></div>
  </div>
  <div class="card studio-preview-column"><h2>Pratinjau Discord</h2><div class="muted">Preview mengikuti struktur Components V2. Tampilan akhir dapat sedikit berbeda di Discord.</div><div class="discord-preview-shell"><div class="discord-preview-user"><span class="discord-bot-avatar">DC</span><div><b>DC STORE</b> <small>APP</small><div class="muted">Today at 12:00 PM</div></div></div><div id="v2Preview" class="v2-preview"></div></div><h3>Riwayat &amp; Jadwal</h3><div id="sList"></div></div>
 </div>
</section>`);
if(botCard){$("botChatMount").appendChild(botCard);botCard.classList.add("studio-user-card");const botTitle=botCard.querySelector("h2");if(botTitle)botTitle.textContent="Pilih penerima Discord";const botDescription=botCard.querySelector("p");if(botDescription)botDescription.textContent="Cari anggota server menggunakan username atau Discord User ID.";const msgLabel=botCard.querySelector('label[for="botChatMessage"]');if(msgLabel)msgLabel.classList.add("hidden");$("botChatMessage").classList.add("hidden");$("botChatSend").classList.add("hidden");$("botChatCount").classList.add("hidden");}
$("sDest").addEventListener("change",()=>{const user=$("sDest").value==="user";$("destinationChannel").classList.toggle("hidden",user);$("destinationUser").classList.toggle("hidden",!user)});
$("toggleImport").onclick=()=>{$("importPanel").classList.toggle("hidden")};
$("closeImport").onclick=()=>$("importPanel").classList.add("hidden");
$("applyImport").onclick=()=>{const b=$("applyImport");b.disabled=true;try{const imported=parsePayload($("importJson").value);$("v2Json").value=JSON.stringify(imported,null,2);selectedPath=[];renderStructure();preview();$("importPanel").classList.add("hidden");$("importJson").value="";notice("JSON berhasil diterapkan. Struktur komponen dan pratinjau sudah diperbarui.")}catch(e){$("v2Validation").textContent="Import gagal: "+e.message;$("v2Validation").className="status error";notice("JSON belum diterapkan. Periksa format dan detail error.")}finally{b.disabled=false}};
$("addV2").onclick=()=>{try{addComponent($("addV2Type").value)}catch(e){notice(e.message)}};
$("v2Json").addEventListener("input",()=>{renderStructure();preview()});
$("v2Structure").addEventListener("click",e=>{
 const pick=e.target.closest("[data-select]"),up=e.target.closest("[data-up]"),down=e.target.closest("[data-down]"),remove=e.target.closest("[data-remove]"),add=e.target.closest("[data-add]");
 if(add){const key=add.dataset.add;const select=[...$("v2Structure").querySelectorAll("[data-add-type]")].find(x=>x.dataset.addType===key);try{addComponent(select?.value,key.split(".").map(Number))}catch(err){notice(err.message)}return}
 const path=(pick||up||down||remove)?.dataset; if(!path)return;
 const key=pick?"select":up?"up":down?"down":"remove";const indices=path[key].split(".").map(Number);
 if(key==="select"){selectedPath=indices;renderStructure();return}
 updateTree(p=>{const list=listAt(p.components,indices);const i=indices.at(-1);if(key==="remove"){list.splice(i,1);selectedPath=[]}else{const j=i+(key==="up"?-1:1);[list[i],list[j]]=[list[j],list[i]];selectedPath=indices.slice(0,-1).concat(j)}});
});
$("v2Properties").addEventListener("click",e=>{
 const add=e.target.closest("[data-gallery-add]"),remove=e.target.closest("[data-gallery-remove]");
 if(!add&&!remove)return;
 updateTree(p=>{const gallery=nodeAt(selectedPath,p.components);if(!Array.isArray(gallery.items))gallery.items=[];if(add){if(gallery.items.length<10)gallery.items.push({media:{url:""},description:"",spoiler:false})}else gallery.items.splice(Number(remove.dataset.galleryRemove),1)});
});
$("v2Properties").addEventListener("change",async e=>{
 const fileIndex=e.target.dataset.galleryFile;
 if(fileIndex!=null){
  const file=e.target.files?.[0];if(!file)return;
  if(!/^image\/(png|jpeg|webp|gif)$/.test(file.type)||file.size>4*1024*1024){notice("Pilih PNG, JPG, WEBP, atau GIF maksimal 4 MB.");e.target.value="";return}
  const reader=new FileReader();
  reader.onload=async()=>{
   try{
    const data=String(reader.result||"").split(",")[1]||"";
    const uploaded=await api({action:"upload",mime:file.type,file_name:file.name,data_base64:data});
    updateTree(p=>{const item=nodeAt(selectedPath,p.components).items[Number(fileIndex)];item.media={url:uploaded.url}});
    notice("Gambar berhasil diunggah.");
   }catch(error){notice("Upload gagal: "+error.message)}
  };
  reader.onerror=()=>notice("Browser gagal membaca file gambar.");
  reader.readAsDataURL(file);return;
 }
 const urlIndex=e.target.dataset.galleryUrl,altIndex=e.target.dataset.galleryAlt,spoilerIndex=e.target.dataset.gallerySpoiler;
 if(urlIndex!=null||altIndex!=null||spoilerIndex!=null){
  const index=Number(urlIndex??altIndex??spoilerIndex);
  updateTree(p=>{const item=nodeAt(selectedPath,p.components).items[index];if(urlIndex!=null)item.media={url:e.target.value.trim()};if(altIndex!=null)item.description=e.target.value;if(spoilerIndex!=null)item.spoiler=e.target.checked});
  return;
 }
});
$("v2Properties").addEventListener("change",e=>{const key=e.target.dataset.prop;if(!key)return;try{updateTree(p=>{const list=listAt(p.components,selectedPath);const n=list[selectedPath.at(-1)];const kind=e.target.dataset.kind;if(kind==="json"){try{n[key]=JSON.parse(e.target.value)}catch{throw Error("Properti "+key+" harus berupa JSON valid.")}}else n[key]=kind==="number"?Number(e.target.value):kind==="boolean"?e.target.checked:kind==="color"?parseInt(e.target.value.slice(1),16):e.target.value;if(key==="style"&&(Number(n.type)===2||Number(n.type)===26)){const style=Number(n.style),isMenu=Number(n.type)===26,linkStyle=isMenu?3:5;if(style===linkStyle){delete n.custom_id;delete n.sku_id;if(!n.url)n.url="https://example.com"}else if(!isMenu&&style===6){delete n.custom_id;delete n.url;if(!n.sku_id)n.sku_id=""}else{delete n.url;delete n.sku_id;if(!n.custom_id)n.custom_id="studio_action_"+crypto.randomUUID().replace(/-/g,"").slice(0,16)}}})}catch(err){notice(err.message);renderProperties()}});

$("v2Send").onclick=send; $("sNew").onclick=reset;$("sNewBottom").onclick=reset;
$("sList").addEventListener("click",async e=>{
 const editButton=e.target.closest("button[data-edit]"),deleteButton=e.target.closest("button[data-del]");
 const id=editButton?.dataset.edit,del=deleteButton?.dataset.del;
 try{
  if(del){
   if(!confirm("Hapus pesan dari riwayat? Pesan Discord yang sudah terkirim tidak ikut dihapus."))return;
   deleteButton.disabled=true;
   try{await api({action:"delete",id:del});notice("Histori berhasil dihapus.");await refresh()}
   catch(error){deleteButton.disabled=false;throw error}
   return;
  }
  if(!id)return;const m=messages.find(x=>x.id===id);if(!m)return;
  editing=m.id;$("sDest").value=m.destination_type||"channel";$("sDest").dispatchEvent(new Event("change"));$("sDest").disabled=true;
  if(m.destination_type!=="user"){
   const channelId=String(m.channel_id||"");
   if(channelId&&!Array.from($("sCh").options).some(option=>option.value===channelId))$("sCh").add(new Option("#channel-"+channelId.slice(-4)+" · channel sebelumnya",channelId));
   $("sCh").value=channelId;$("sCh").disabled=true;
  }else{window.botChatRecipient=null}
  $("sAt").value=m.next_at&&!m.message_id?new Date(m.next_at-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16):"";
  $("sRep").value=String(m.repeat_min||0);$("sRep").disabled=!!m.message_id;$("sAt").disabled=!!m.message_id;$("v2Send").textContent="Update";
  const payload=m.payload_json?parsePayload(JSON.parse(m.payload_json)):{flags:V2,components:[{type:10,content:m.content||""}]};
  $("v2Json").value=JSON.stringify(payload,null,2);
  selectedPath=payload.components.length?[0]:[];
  renderStructure();
  preview();$("v2Json").focus();
 }catch(err){notice(err.message)}
});
const base=window.tab;
window.tab=n=>{if(n==="botChat")n="studio";if(n!=="studio"){base(n);$("panel-studio").classList.add("hidden");return}base("home");$("panel-home").classList.add("hidden");$("panel-botChat").classList.add("hidden");$("panel-studio").classList.remove("hidden");document.querySelectorAll(".tab").forEach(x=>x.classList.toggle("active",x.dataset.tab==="studio"));refresh().catch(e=>notice(e.message))};
$("v2Json").value=JSON.stringify({flags:V2,components:[{type:10,content:"**DC STORE**\\nSelamat datang."}]},null,2);selectedPath=[0];renderStructure();preview();
if(!botPanel?.classList.contains("hidden"))botPanel.classList.add("hidden");
document.addEventListener("dcstore:guild-changed",()=>refresh().catch(e=>notice(e.message)));
})();
