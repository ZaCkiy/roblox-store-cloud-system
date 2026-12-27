// Progressive UI enhancement for the Control Panel.
// Keeps navigation and all business actions owned by the existing application code.
(()=>{
 const $=(s,r=document)=>r.querySelector(s);
 const qa=(s,r=document)=>[...r.querySelectorAll(s)];
 const icons={
  home:'M3 10.8 12 3l9 7.8M5.5 9.5V21h13V9.5M9 21v-7h6v7',
  products:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  botChat:'M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v9a2.5 2.5 0 0 1-2.5 2.5H9l-5 4v-15.5Z',
  dashboard:'M3 3h8v8H3zM13 3h8v5h-8zM13 10h8v11h-8zM3 13h8v8H3z',
  services:'M4 5h16M4 12h16M4 19h16M8 2v6M16 9v6'
 };
 const labels={home:"Beranda",products:"Produk",botChat:"Pesan",dashboard:"Dashboard",services:"Layanan"};
 const svg=path=>'<svg class="ux-i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="'+path+'"/></svg>';
 const paint=()=>{
  qa(".tabs .tab").forEach(tab=>{
   const key=tab.dataset.tab;
   if(!key)return;
   if(icons[key]&&!tab.querySelector("svg.ux-i")){
    const label=labels[key]||tab.textContent.trim();
    tab.innerHTML=svg(icons[key])+"<span>"+label+"</span>";
   }
   if(tab.classList.contains("active"))tab.setAttribute("aria-current","page");
   else tab.removeAttribute("aria-current");
  });
 };
 const app=$("#app");\n if(app)app.tabIndex=-1;\n const nav=$(".tabs");\n if(nav&&!$(".ux-skip-link")){const skip=document.createElement("a");skip.className="ux-skip-link";skip.href="#app";skip.textContent="Lewati navigasi, ke konten utama";document.body.prepend(skip);skip.addEventListener("click",()=>requestAnimationFrame(()=>app?.focus({preventScroll:true})));}
 if(nav){
  nav.addEventListener("click",()=>requestAnimationFrame(paint));
  new MutationObserver(paint).observe(nav,{attributes:true,subtree:true,attributeFilter:["class","data-tab"]});
 }
 paint();
 // Make status and content transitions respect the active route without changing tab() behavior.
 document.addEventListener("click",e=>{
  if(e.target.closest(".tab"))requestAnimationFrame(()=>{
   const active=$(".tabs .tab.active");
   const panel=active&&$("#panel-"+active.dataset.tab);
   if(panel){panel.setAttribute("tabindex","-1");panel.focus({preventScroll:true})}
  });
 });
})();
