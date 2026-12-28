// Navigasi Control Panel: hanya Beranda, Produk, dan Message Studio.
(()=>{
 const $=(s,r=document)=>r.querySelector(s);
 const qa=(s,r=document)=>[...r.querySelectorAll(s)];
 const removed=["dashboard","mainMenu","services","payments","ticketSettings","codes","commands","admins","navigation","logs"];
 const items={
  home:["Beranda","M3 10.8 12 3l9 7.8M5.5 9.5V21h13V9.5M9 21v-7h6v7"],
  products:["Produk","M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"],
  studio:["Pesan","M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v9a2.5 2.5 0 0 1-2.5 2.5H9l-5 4z"]
 };
 // Panel tetap ada di DOM (skrip lama masih mengisinya), tetapi tidak pernah tampil.
 document.head.insertAdjacentHTML("beforeend",'<style>'+removed.map(n=>"#panel-"+n).join(",")+'{display:none!important}button,.tab,select,input:not([type=checkbox]):not([type=color]){min-height:44px!important}.v2-icon-action{width:44px!important;height:44px!important}:focus-visible{outline:2px solid #d0bcff!important;outline-offset:2px}@media(max-width:899px){.tabs{display:grid!important;grid-template-columns:repeat(3,1fr)!important}.tabs .tab{width:100%!important;min-width:0;border-radius:16px!important}}@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}</style>');
 const paint=()=>{
  qa(".tabs .tab").forEach(tab=>{
   const key=tab.dataset.tab;
   if(removed.includes(key)){tab.remove();return}
   const item=items[key];
   if(item&&!tab.querySelector("svg.ux-i"))tab.innerHTML='<svg class="ux-i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+item[1]+'"/></svg><span>'+item[0]+"</span>";
   if(tab.classList.contains("active"))tab.setAttribute("aria-current","page");else tab.removeAttribute("aria-current");
  });
  if(removed.includes(location.hash.slice(1))){history.replaceState(null,"","#home");window.tab("home")}
 };
 const nav=$(".tabs");
 if(nav){
  nav.addEventListener("click",()=>requestAnimationFrame(paint));
  new MutationObserver(paint).observe(nav,{childList:true,attributes:true,subtree:true,attributeFilter:["class"]});
 }
 addEventListener("hashchange",paint);
 paint();
})();
