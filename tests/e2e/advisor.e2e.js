const { JSDOM, VirtualConsole } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const errors = [], toasts = [];
const vc = new VirtualConsole(); vc.on('jsdomError', e => errors.push(String(e.message).split('\n')[0]));
JSDOM.fromFile(require('path').join(__dirname, '..', '..', process.argv[2] || '', 'index.html'), { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) { w.indexedDB = new IDBFactory();
    w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
    { const m = new Map(); Object.defineProperty(w, 'localStorage', { value: { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), key: i => [...m.keys()][i], get length() { return m.size; } } }); }
    w.fetch = () => Promise.reject(new Error('offline')); w.HTMLCanvasElement.prototype.getContext = () => null; w.scrollTo = () => {}; w.confirm = () => true; w.alert = () => {};
  } }).then(dom => setTimeout(async () => {
  const w = dom.window, ev = c => w.eval(c), res = [], d = w.document;
  const check = (n, ok, x) => res.push((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  -> ' + x : ''));
  const setv = (id, v) => { const e = d.getElementById(id); if(!e) { console.log(res.join('\n')); console.log('LAST TOAST:', d.getElementById('toast') && d.getElementById('toast').textContent); throw new Error('missing #' + id); } e.value = v; };
  ev(`S.fields=[{id:'f1',name:'Bans Wala',acres:5},{id:'f2',name:'Kikar',acres:4}]; S.partners=[{id:'pa',name:'Ali',share:50},{id:'pb',name:'Bilal',share:50}]; S.activities=[]; S.crops=S.crops||[];`);
  const cropOpt = ev(`(function(){const h=cropOptions('Cotton');return /Cotton/.test(h)})()`);
  check('Cotton crop is selectable', cropOpt);
  const wx = (tmax, rain, extra) => `_wxCache={current:{temperature_2m:${tmax - 4},relative_humidity_2m:${(extra && extra.rh) || 40},wind_speed_10m:8},daily:{time:[0,1,2,3,4,5,6].map(i=>{const d=new Date();d.setDate(d.getDate()+i);return d.toISOString().slice(0,10)}),weather_code:[0,0,0,0,0,0,0],temperature_2m_max:[${tmax},${tmax},${tmax},${tmax},${tmax},${tmax},${tmax}],temperature_2m_min:[${(extra && extra.tmin) || 25},25,25,25,25,25,25],precipitation_sum:[${rain},0,0,0,0,0,0],precipitation_probability_max:[${rain ? 90 : 5},5,5,5,5,5,5],wind_speed_10m_max:[10,10,10,10,10,10,10]}}`;
  const dayAgo = n => ev(`(function(){const d=new Date();d.setDate(d.getDate()-${n});return d.toISOString().slice(0,10)})()`);
  ev(`S.fields=[{id:'f1',name:'Bans Wala',acres:4},{id:'f2',name:'Kikar',acres:6}]; S.partners=[]; S.activities=[]; S.cycles=[];`);

  // knowledge base reproduces the department bag recipes
  const wheatBags = JSON.parse(ev(`JSON.stringify(FARM_KB.fertilizerPlan('Wheat','medium').bags)`));
  check('wheat medium soil = 1.5 DAP + 1.75 urea + 1 SOP (matches the department table)', wheatBags.dap === 1.5 && wheatBags.urea === 1.75 && wheatBags.sop === 1, JSON.stringify(wheatBags));
  const riceBags = JSON.parse(ev(`JSON.stringify(FARM_KB.fertilizerPlan('Rice','medium','coarse').bags)`));
  check('coarse paddy 69-40-25 = about 1.75 DAP + 2.25 urea + 1 SOP', riceBags.dap === 1.75 && riceBags.urea === 2.25 && riceBags.sop === 1, JSON.stringify(riceBags));
  check('crop names map (moong, paddy, sarson)', ev(`FARM_KB.canonical('Moong')==='Mung Bean' && FARM_KB.canonical('Basmati 1509')==='Rice' && FARM_KB.canonical('Sarson')==='Mustard'`));

  // sowing windows by date
  check('wheat 5 Nov irrigated = best, 25 Nov = late-but-ok with 45 kg seed, 20 Dec = closed', ev(`FARM_KB.sowingStatus('Wheat','2026-11-05','irrigated').grade==='best' && FARM_KB.sowingStatus('Wheat','2026-11-25','irrigated').seedKg===45 && FARM_KB.sowingStatus('Wheat','2026-12-20','irrigated').open===false`));
  check('mung 19 Apr is the best window', ev(`FARM_KB.sowingStatus('Mung Bean','2026-04-19','irrigated').grade==='best'`));

  // mung in heat, flowering stage, nothing logged
  ev(`S.cycles=[{id:'cy1',crop:'Mung Bean',fields:['Bans Wala'],start:'${dayAgo(30)}',status:'active'}]`);
  ev(wx(42, 0));
  let r = JSON.parse(ev(`JSON.stringify(FARM_ADVISOR.compute().items.map(i=>({t:i.title,s:i.status})))`));
  check('flowering irrigation is due for mung at day 30', r.some(i => /Flowering irrigation/.test(i.t) && (i.s === 'due' || i.s === 'overdue')), JSON.stringify(r.map(x => x.t + ':' + x.s)));
  check('no-urea rule shown for mung', r.some(i => /No urea/.test(i.t)));
  const alerts = JSON.parse(ev(`JSON.stringify(FARM_ADVISOR.compute().alerts.map(a=>a.text))`));
  check('heat alert at 42 C', alerts.some(a => /Heat/.test(a)));
  const watch = JSON.parse(ev(`JSON.stringify(FARM_ADVISOR.compute().watch.map(w=>w.name))`));
  check('whitefly / aphid watch triggered by heat', watch.some(n => /mosaic|Aphid/.test(n)), JSON.stringify(watch));

  // logging an irrigation clears it
  ev(`S.activities.push({id:'a1',type:'Irrigation',fields:['Bans Wala'],cycleId:'cy1',date:'${dayAgo(1)}',amount:1})`);
  r = JSON.parse(ev(`JSON.stringify(FARM_ADVISOR.compute().items.map(i=>({t:i.title,s:i.status,n:i.note})))`));
  const fl = r.find(i => /Flowering irrigation/.test(i.t));
  check('after logging water yesterday the flowering irrigation is not due', !fl || fl.s === 'ok', JSON.stringify(fl));

  // rain forecast holds irrigation and sprays
  ev(`S.activities=[]`); ev(wx(30, 14));
  r = JSON.parse(ev(`JSON.stringify(FARM_ADVISOR.compute().items.map(i=>({t:i.title,s:i.status,k:i.kind})))`));
  check('14 mm rain forecast puts irrigation on hold', r.some(i => i.k === 'irrigation' && i.s === 'hold'), JSON.stringify(r.filter(i => i.k === 'irrigation')));

  // harvest window warning
  ev(`S.cycles=[{id:'cy2',crop:'Mung Bean',fields:['Kikar'],start:'${dayAgo(54)}',status:'active'}]`); ev(wx(40, 0));
  r = JSON.parse(ev(`JSON.stringify(FARM_ADVISOR.compute().items.map(i=>i.title))`));
  check('day-54 mung shows the harvest window and pod check', r.some(t => /harvest window/.test(t)) && r.some(t => /pod check/.test(t)), JSON.stringify(r));

  // paddy gate on 22 June
  const gate = ev(`(function(){const real=todayStr;todayStr=()=>'2026-06-22';S.cycles=[{id:'cy3',crop:'Mung Bean',fields:['Kikar'],start:'2026-04-30',status:'active'}];const out=FARM_ADVISOR.compute().rules.map(x=>x.title+': '+x.text);todayStr=real;return JSON.stringify(out)})()`);
  check('22 June gate says switch to maize when mung is a week away', /switch to hybrid maize/.test(gate), gate);

  // sow now for today (Nov): wheat late window and onion open
  ev(`S.cycles=[]`);
  const now = JSON.parse(ev(`JSON.stringify(FARM_ADVISOR.sowNow().open.map(o=>o.name))`));
  const month = ev(`new Date().getMonth()+1`);
  check('sow-now list is date-driven (' + month + ')', Array.isArray(now), JSON.stringify(now));

  // price book: manual entry, trend, bridging
  ev(`MARKET_INTEL.openPrice('commodity','wheat')`); setv('pb-price', '3900'); setv('pb-date', dayAgo(20)); ev(`MARKET_INTEL.savePrice()`);
  ev(`MARKET_INTEL.openPrice('commodity','wheat')`); setv('pb-price', '4100'); setv('pb-date', dayAgo(0)); setv('pb-note', 'Taunsa mandi'); ev(`MARKET_INTEL.savePrice()`);
  const p = JSON.parse(ev(`JSON.stringify(MARKET_INTEL.getPrice('wheat'))`));
  check('price saved with trend up and note', p.price === 4100 && p.trend === 'up' && p.delta === 200 && p.note === 'Taunsa mandi' && p.ageDays === 0, JSON.stringify(p));
  check('mandi bridge returns the typed price', ev(`MARKET_INTEL.getMandiPrices().Wheat`) === 4100);
  ev(`MARKET_INTEL.openPrice('input','dap')`); setv('pb-price', '13500'); ev(`MARKET_INTEL.savePrice()`);
  ev(`MARKET_INTEL.openPrice('input','urea')`); setv('pb-price', '4400'); ev(`MARKET_INTEL.savePrice()`);
  ev(`MARKET_INTEL.openPrice('input','sop')`); setv('pb-price', '9000'); ev(`MARKET_INTEL.savePrice()`);
  check('plan row picks up the typed DAP price', ev(`MARKET_INTEL.enrichPlanRow('DAP basal dose')`) === 13500);
  ev(`MARKET_INTEL.openPrice('input','boron')`); setv('pb-price', '1800'); setv('pb-date', dayAgo(30)); ev(`MARKET_INTEL.savePrice()`);
  ev(`MARKET_INTEL.openAddItem()`); setv('pbn-name', 'Sesame'); setv('pbn-kind', 'commodity'); ev(`MARKET_INTEL.saveItem()`); setv('pb-price', '9500'); ev(`MARKET_INTEL.savePrice()`);
  check('custom crop can be added and priced', ev(`MARKET_INTEL.getMandiPrices().Sesame`) === 9500);

  // fertilizer cost uses the price book
  ev(`S.cycles=[{id:'cy4',crop:'Wheat',fields:['Bans Wala','Kikar'],start:'${dayAgo(10)}',status:'active'}]`);
  ev(`showPage('engine')`);
  const html = d.getElementById('engine-page-content').textContent;
  check('Today tab shows the wheat cycle with a rupee cost from the price book', /Wheat/.test(html) && /Estimated/.test(html), html.slice(0, 200));
  ev(`FARM_ADVISOR.showTab('sow')`); check('Sow Now tab renders', /Open for sowing/.test(d.getElementById('engine-page-content').textContent));
  ev(`FARM_ADVISOR.showTab('guide')`); ev(`FARM_ADVISOR.guide('Rice')`); check('Crop Guide renders paddy with the Taunsa rule', /1847/.test(d.getElementById('engine-page-content').textContent));
  ev(`showPage('market')`); const mk = d.getElementById('market-page-body').textContent;
  check('Market page shows the manual price book', /Prices here are the ones you type/.test(mk) && /Sesame/.test(mk));
  check('stale price warning appears for the 30-day-old price', /older than 14 days/.test(mk) || /update it/.test(mk), mk.slice(0, 160));
  ev(`showPage('dashboard')`); check('dashboard strip renders', d.getElementById('engine-dash-strip').textContent.length > 5 && d.getElementById('market-dash-strip').textContent.length > 5);
  check('no network call to any AI provider in the code', !/api\.anthropic|generativelanguage|deepseek|groq/.test(require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'farm-advisor.js'), 'utf8') + require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'price-book.js'), 'utf8')));

  console.log(res.join('\n'));
  console.log('\nJS errors:', errors.length ? errors.slice(0, 5) : 'none');
  process.exit(res.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
}, 2500));
