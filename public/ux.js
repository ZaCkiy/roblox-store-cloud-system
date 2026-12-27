// Progressive UI enhancement for the Control Panel.
// Keeps navigation and all business actions owned by the existing application code.
(()=>{
 const $=(s,r=document)=>r.querySelector(s);
 const qa=(s,r=document)=>[...r.querySelectorAll(s)];
 const icons={
  home:'M3 10.8 12 3l9 7.8M5.5 9.5V21h13V9.5M9 21v-7h6v7',
  products:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  studio:'M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v9a2.5 2.5 0 0 1-2.5 2.5H9l-5 4v-15.5Z',
  dashboard:'M3 3h8v8H3zM13 3h8v5h-8zM13 10h8v11h-8zM3 13h8v8H3z',
  mainMenu:'M3 7h18l-2 13H5L3 7ZM8 7a4 4 0 0 1 8 0M3 7l2-4h14l2 4',
  services:'M4 5h16M4 12h16M4 19h16M8 2v6M16 9v6',
  payments:'M3 6h18v12H3zM3 10h18M7 15h4',
  ticketSettings:'M12 2v3M12 19v3M4.93 4.93l2.12 2.12m9.9 9.9 2.12 2.12M2 12h3m14 0h3M4.93 19.07l2.12-2.12m9.9-9.9 2.12-2.12M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
  codes:'M4 6h16v12H4zM8 6v12M16 6v12M10 10h4M10 14h4',
  commands:'M4 5l6 7-6 7M12 19h8',
  admins:'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM20 8v6m-3-3h6',
  navigation:'M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6',
  logs:'M3 12a9 9 0 1 0 2.64-6.36L3 8m0-5v5h5m4-1v5l4 2',
  account:'M20 21a8 8 0 0 0-16 0M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z'
 };
 const labels={home:"Beranda",products:"Produk",studio:"Message Studio",dashboard:"Dashboard",mainMenu:"Main Menu",services:"Service Manager",payments:"Payments",ticketSettings:"Ticket Settings",codes:"Kode Diskon",commands:"Commands",admins:"Admins",navigation:"Navigasi & Pesan",logs:"Riwayat",account:"Account"};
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
 const app=$("#app");
 if(app)app.tabIndex=-1;
 const nav=$(".tabs");
 if(nav&&!$(".ux-skip-link")){const skip=document.createElement("a");skip.className="ux-skip-link";skip.href="#app";skip.textContent="Lewati navigasi, ke konten utama";document.body.prepend(skip);skip.addEventListener("click",()=>requestAnimationFrame(()=>app?.focus({preventScroll:true})));}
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
