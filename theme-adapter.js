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
    let node=el;
    while(node&&node.nodeType===Node.ELEMENT_NODE) {
      const style=window.getComputedStyle(node);
      const color=parseColor(style.backgroundColor);
      if(color&&color.a>.94) return color;
      if(style.backgroundImage&&style.backgroundImage!=='none') {
        const first=style.backgroundImage.match(/rgba?\([^)]*\)|#[0-9a-f]{3,8}/i);
        const imageColor=first&&parseColor(first[0]);
        if(imageColor&&imageColor.a>.3) return imageColor;
      }
      node=node.parentElement;
    }
    return parseColor(window.getComputedStyle(document.documentElement).backgroundColor)||{r:18,g:24,b:21,a:1};
  }
  function tagElement(el) {
    if(!(el instanceof Element)) return;
    const inlineBg=parseColor(el.style?.backgroundColor);
    if(inlineBg&&inlineBg.a>.8&&luminance(inlineBg)>.72) el.dataset.afmInlineSurface=hueGroup(inlineBg);
    else delete el.dataset.afmInlineSurface;

    const hasVisibleText=directText(el)||(el.querySelector('svg')&&(el.getAttribute('aria-label')||el.getAttribute('title')));
    if(hasVisibleText) {
      const inlineForeground=parseColor(el.style?.color);
      const foreground=inlineForeground||parseColor(window.getComputedStyle(el).color);
      const background=effectiveBackground(el);
      if(foreground&&contrast(foreground,background)<4.5) el.dataset.afmLowContrast=hueGroup(foreground);
      else if(!inlineForeground&&!el.dataset.afmLowContrast) delete el.dataset.afmLowContrast;
      else if(inlineForeground) delete el.dataset.afmLowContrast;
    } else delete el.dataset.afmLowContrast;
  }
  function refresh(root=document) {
    if(root instanceof Element) tagElement(root);
    if(root.querySelectorAll) root.querySelectorAll('*').forEach(tagElement);
  }
  window.AFM_THEME_ADAPTER={refresh};
  refresh();
  if(typeof MutationObserver!=='undefined') {
    const observer=new MutationObserver(records=>records.forEach(record=>{
      if(record.type==='attributes') refresh(record.target);
      else record.addedNodes.forEach(node=>{if(node.nodeType===Node.ELEMENT_NODE)refresh(node);});
    }));
    observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['style','class','data-theme']});
  }
})();
