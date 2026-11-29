/*
 * Villicus theme contrast guard.
 * Legacy screens still generate inline colors, so a semantic stylesheet alone
 * cannot guarantee readable text. This adapter tags low-contrast inline colors
 * with semantic attributes; style.css resolves them with the active palette.
 */
(() => {
  if(typeof document==='undefined'||typeof window==='undefined') return;

  const parseColor = value => {
    const text=String(value||'').trim().toLowerCase();
    let m=text.match(/^#([0-9a-f]{3,8})$/i);
    if(m) {
      let hex=m[1];
      if(hex.length===3||hex.length===4) hex=[...hex].map(ch=>ch+ch).join('');
      if(hex.length===6||hex.length===8) return {r:parseInt(hex.slice(0,2),16),g:parseInt(hex.slice(2,4),16),b:parseInt(hex.slice(4,6),16),a:hex.length===8?parseInt(hex.slice(6,8),16)/255:1};
    }
    m=text.match(/^rgba?\(\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:\s*[,/]\s*([\d.]+)%?\s*)?\)$/);
    if(m) return {r:Number(m[1]),g:Number(m[2]),b:Number(m[3]),a:m[4]===undefined?1:(Number(m[4])>1?Number(m[4])/100:Number(m[4]))};
    return null;
  };
  const luminance = color => {
    if(!color) return 0;
    const channel=v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;};
    return .2126*channel(color.r)+.7152*channel(color.g)+.0722*channel(color.b);
  };
  const contrast = (a,b) => { const x=luminance(a),y=luminance(b); return (Math.max(x,y)+.05)/(Math.min(x,y)+.05); };
  const composite = (foreground,background) => {
    if(!foreground) return background;
    if(!background||foreground.a>=.99) return {...foreground,a:1};
    const a=foreground.a+(background.a||1)*(1-foreground.a);
    if(a<=0) return {r:0,g:0,b:0,a:0};
    return {r:(foreground.r*foreground.a+background.r*(background.a||1)*(1-foreground.a))/a,g:(foreground.g*foreground.a+background.g*(background.a||1)*(1-foreground.a))/a,b:(foreground.b*foreground.a+background.b*(background.a||1)*(1-foreground.a))/a,a};
  };
  const hueGroup = color => {
    if(!color) return 'neutral';
    const r=color.r/255,g=color.g/255,b=color.b/255,max=Math.max(r,g,b),min=Math.min(r,g,b),delta=max-min;
    if(delta<.08) return 'neutral';
    let hue=0;
    if(max===r) hue=60*(((g-b)/delta)%6);
    else if(max===g) hue=60*((b-r)/delta+2);
    else hue=60*((r-g)/delta+4);
    if(hue<0) hue+=360;
    if(hue>=345||hue<18||hue>=335) return 'red';
    if(hue<48) return 'amber';
    if(hue<165) return 'green';
    if(hue<255) return 'blue';
    if(hue<315) return 'purple';
    return 'red';
  };
  const directText = el => [...el.childNodes].some(node=>node.nodeType===Node.TEXT_NODE&&node.textContent.trim());
  function effectiveBackground(el) {
    const chain=[];
    for(let node=el;node&&node.nodeType===Node.ELEMENT_NODE;node=node.parentElement) chain.unshift(node);
    let background=parseColor(window.getComputedStyle(document.documentElement).backgroundColor)||{r:18,g:24,b:21,a:1};
    for(const node of chain) {
      const style=window.getComputedStyle(node);
      if(node.classList?.contains('hdr')&&document.documentElement.dataset.theme==='light') {
        const pageSurface=window.getComputedStyle(document.documentElement).getPropertyValue('--bg');
        background=parseColor(pageSurface)||background;
        continue;
      }
      const colors=style.backgroundImage&&style.backgroundImage!=='none'
        ? (style.backgroundImage.match(/rgba?\([^)]*\)|#[0-9a-f]{3,8}/ig)||[]).map(parseColor).filter(Boolean)
        : [];
      const opaque=colors.find(color=>color.a>.94);
      if(opaque) {
        const overlay=colors.find(color=>color.a>.03&&color.a<=.94);
        background=overlay?composite(overlay,opaque):opaque;
        continue;
      }
      const color=parseColor(style.backgroundColor);
      if(color&&color.a>0) background=composite(color,background);
      const overlay=colors.find(item=>item.a>.03);
      if(overlay) background=composite(overlay,background);
    }
    return background;
  }
  function tagElement(el) {
    if(!(el instanceof Element)) return;
    const inlineBg=parseColor(el.style?.backgroundColor);
    if(inlineBg&&inlineBg.a>.8&&luminance(inlineBg)>.72) el.dataset.afmInlineSurface=hueGroup(inlineBg);
    else delete el.dataset.afmInlineSurface;

    const hasVisibleText=directText(el)||(el.querySelector('svg')&&(el.getAttribute('aria-label')||el.getAttribute('title')));
    if(hasVisibleText) {
      delete el.dataset.afmLowContrast;
      const inlineForeground=parseColor(el.style?.color);
      const foreground=inlineForeground||parseColor(window.getComputedStyle(el).color);
      const background=effectiveBackground(el);
      if(foreground&&contrast(foreground,background)<4.5) el.dataset.afmLowContrast=hueGroup(foreground);
    } else delete el.dataset.afmLowContrast;
  }
  function refresh(root=document) {
    if(root instanceof Element) tagElement(root);
    if(root.querySelectorAll) root.querySelectorAll('*').forEach(tagElement);
  }
  window.AFM_THEME_ADAPTER={refresh};

  // Perf: the old version ran refresh() synchronously on every class/style change
  // anywhere (including the .active toggle on every page when switching tabs) and
  // re-scanned every descendant with getComputedStyle. Now changes are batched,
  // de-duplicated and processed in small time-sliced chunks while the browser is idle.
  const idle=window.requestIdleCallback||(cb=>setTimeout(()=>cb({timeRemaining:()=>8}),32));
  const pendingTree=new Set(), pendingSelf=new Set();
  let fullRefresh=false, scheduled=false;
  const visible=el=>el.isConnected&&!(el.closest&&el.closest('.page:not(.active)'));
  function work(deadline) {
    scheduled=false;
    if(fullRefresh) { fullRefresh=false; pendingTree.add(document.body); }
    const treeJobs=[...pendingTree]; pendingTree.clear();
    const selfJobs=[...pendingSelf]; pendingSelf.clear();
    selfJobs.forEach(el=>{ if(visible(el)) tagElement(el); });
    const queue=[];
    treeJobs.forEach(root=>{
      if(!visible(root)) return;
      queue.push(root);
      if(root.querySelectorAll) root.querySelectorAll('*').forEach(n=>queue.push(n));
    });
    (function slice() {
      const budget=deadline&&deadline.timeRemaining?Math.max(4,deadline.timeRemaining()):8;
      const t0=performance.now();
      while(queue.length&&performance.now()-t0<budget) tagElement(queue.shift());
      if(queue.length) idle(slice);
    })();
  }
  function schedule() { if(!scheduled) { scheduled=true; idle(work,{timeout:400}); } }
  window.AFM_THEME_ADAPTER.refresh=(root=document)=>{
    if(root===document||root===document.documentElement) fullRefresh=true; else pendingTree.add(root);
    schedule();
  };
  fullRefresh=true; schedule();
  if(typeof MutationObserver!=='undefined') {
    const observer=new MutationObserver(records=>{
      for(const record of records) {
        if(record.type==='attributes') {
          // Theme/accent switches restyle everything; other attribute changes only affect the element itself.
          if(record.target===document.documentElement) fullRefresh=true;
          else if(record.target.nodeType===1) pendingSelf.add(record.target);
        } else record.addedNodes.forEach(node=>{if(node.nodeType===Node.ELEMENT_NODE)pendingTree.add(node);});
      }
      schedule();
    });
    observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['style','class','data-theme','data-accent']});
  }
})();
