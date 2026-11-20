/* ================================================================
   KHATA — party ledger (suppliers, customers, arhti, lenders, borrowers, banks)
   One signed rolling balance per party:  + = they owe you   - = you owe them
   Entry: sign (+1 you gave / -1 you got) x mode (money | goods | interest | adjust)
   ================================================================ */
const KH_TYPES = ['Supplier','Customer','Arhti / Dealer','Lender','Borrower','Bank / Institution','Labour / Contractor','Other'];
const KH_METHODS = ['Cash','Bank transfer','JazzCash','Easypaisa','Cheque','Other'];
const KH_FARM_TYPES = ['Seed','Fertilizer','Spray','Irrigation','Labor (Shared)','Expense'];
const KH_MODE_LABEL = {money:'Money', goods:'Goods / service', interest:'Interest', adjust:'Adjustment'};

let khFilter = 'all', khSort = 'amount', khTypeFilter = 'all', khSearch = '';
let khCurParty = null, khPeriod = 'all', khFrom = '', khTo = '', khLedgerSearch = '';
let khEditEntryId = null, khEditPartyId = null, khDraftPhotos = [], khEntrySign = -1, khEntryMode = 'money';

const khR2 = n => Math.round((Number(n) || 0) * 100) / 100;
const khMoney = n => Math.round(Math.abs(Number(n) || 0)).toLocaleString('en-US');

function khEnsure() {
  if(!Array.isArray(S.khataParties)) S.khataParties = [];
  if(!Array.isArray(S.khataEntries)) S.khataEntries = [];
}
function khParty(id) { return (S.khataParties || []).find(p => p.id === id) || null; }
function khSortEntries(list) {
  return list.slice().sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.createdAt || '').localeCompare(b.createdAt || ''));
}
function khEntriesOf(pid) { return khSortEntries((S.khataEntries || []).filter(e => e.partyId === pid)); }
function khSigned(e) { return (e.sign < 0 ? -1 : 1) * (Number(e.amount) || 0); }
function khOpening(p) { return Number(p && p.openingBalance) || 0; }
function khBalance(pid) {
  const p = khParty(pid); if(!p) return 0;
  return khR2(khOpening(p) + khEntriesOf(pid).reduce((t, e) => t + khSigned(e), 0));
}
function khAnnualRate(t) { return (t && t.ratePeriod === 'month') ? (Number(t.rate) || 0) * 12 : (Number(t && t.rate) || 0); }

// ---------- rolling ledger rows (optionally for a period; earlier history becomes "brought forward") ----------
function khLedger(pid, range) {
  const p = khParty(pid);
  const from = range && range.from || '', to = range && range.to || '';
  let bal = khOpening(p);
  const all = [];
  if(bal !== 0) all.push({type:'opening', date:p.openingDate || '', gave: bal > 0 ? bal : 0, got: bal < 0 ? -bal : 0, balance: khR2(bal)});
  khEntriesOf(pid).forEach(e => {
    const s = khSigned(e); bal += s;
    all.push({type:'entry', date:e.date, e, gave: s > 0 ? s : 0, got: s < 0 ? -s : 0, balance: khR2(bal)});
  });
  let rows = all, brought = null;
  if(from || to) {
    const before = all.filter(r => from && (r.date || '') < from);
    rows = all.filter(r => (!from || (r.date || '') >= from) && (!to || (r.date || '') <= to));
    brought = before.length ? before[before.length - 1].balance : 0;
  }
  const totals = rows.reduce((t, r) => ({gave: t.gave + r.gave, got: t.got + r.got}), {gave:0, got:0});
  const closing = rows.length ? rows[rows.length - 1].balance : (brought !== null ? brought : khR2(bal));
  return {rows, brought, totals, closing};
}

// ---------- what is due / overdue (payments clear the OLDEST credit first) ----------
function khDue(pid) {
  const p = khParty(pid);
  const bal = khBalance(pid);
  const none = {side:'none', outstanding:0, overdueAmt:0, oldestOverdueDays:0, nextDue:null, open:[]};
  if(!p || Math.abs(bal) < 0.5) return none;
  const side = bal > 0 ? 1 : -1;
  const today = todayStr();
  const bills = []; let credit = 0;
  const op = khOpening(p);
  if(op * side > 0) bills.push({date:p.openingDate || '0000-00-00', amount:Math.abs(op), due:'', entry:null});
  else if(op * side < 0) credit += Math.abs(op);
  khEntriesOf(pid).forEach(e => {
    if(e.sign === side) bills.push({date:e.date, amount:Number(e.amount) || 0, due:e.dueDate || '', entry:e});
    else credit += Number(e.amount) || 0;
  });
  bills.forEach(b => { const use = Math.min(b.amount, credit); b.remaining = khR2(b.amount - use); credit -= use; });
  const open = bills.filter(b => b.remaining > 0.5);
  const overdue = open.filter(b => b.due && b.due < today);
  const upcoming = open.filter(b => b.due && b.due >= today).sort((a, b) => a.due.localeCompare(b.due));
  let oldest = 0;
  overdue.forEach(b => { const d = Math.round((new Date(today + 'T00:00:00') - new Date(b.due + 'T00:00:00')) / 86400000); if(d > oldest) oldest = d; });
  return {side: side > 0 ? 'get' : 'give', outstanding: Math.abs(bal), overdueAmt: khR2(overdue.reduce((t, b) => t + b.remaining, 0)),
    oldestOverdueDays: oldest, nextDue: upcoming[0] ? {date:upcoming[0].due, amount:upcoming[0].remaining} : null, open};
}

function khTotals() {
  let get = 0, give = 0, overdue = 0, overdueParties = 0, active = 0;
  (S.khataParties || []).forEach(p => {
    const b = khBalance(p.id);
    if(b > 0.5) { get += b; active++; } else if(b < -0.5) { give += -b; active++; }
    const d = khDue(p.id);
    if(d.overdueAmt > 0) { overdue += d.overdueAmt; overdueParties++; }
  });
  return {get: khR2(get), give: khR2(give), net: khR2(get - give), overdue: khR2(overdue), overdueParties, active, parties: (S.khataParties || []).length};
}

// ---------- interest (simple, daily; payments clear accrued interest first, then principal) ----------
function khInterestCalc(pid, upto) {
  const p = khParty(pid); const t = p && p.terms;
  if(!t || !t.accrue || !(khAnnualRate(t) > 0)) return null;
  upto = upto || todayStr();
  const entries = khEntriesOf(pid);
  const from = t.interestFrom || (entries[0] && entries[0].date) || p.openingDate || upto;
  const net = khBalance(pid);
  const dir = net < 0 ? -1 : 1;
  let principal = 0, intOut = 0;
  const apply = (s, mode, amt) => {
    if(s === dir && mode !== 'adjust') { if(mode === 'interest') intOut += amt; else principal += amt; }
    else { let pay = amt; const i = Math.min(intOut, pay); intOut -= i; pay -= i; principal = Math.max(0, principal - pay); }
  };
  const op = khOpening(p);
  if(op !== 0) apply(op > 0 ? 1 : -1, 'money', Math.abs(op));
  const events = entries.map(e => ({date:e.date, s:e.sign < 0 ? -1 : 1, mode:e.mode, amt:Number(e.amount) || 0}));
  events.filter(e => e.date <= from).forEach(e => apply(e.s, e.mode, e.amt));
  const later = events.filter(e => e.date > from && e.date <= upto);
  const dayMs = 86400000, rate = khAnnualRate(t) / 100;
  const days = (a, b) => Math.max(0, Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / dayMs));
  let cursor = from, total = 0;
  const base = () => principal + (t.compound ? intOut : 0);
  later.forEach(e => { total += base() * rate * days(cursor, e.date) / 365; cursor = e.date; apply(e.s, e.mode, e.amt); });
  total += base() * rate * days(cursor, upto) / 365;
  return {amount: Math.round(total), from, to: upto, days: days(from, upto), principal: khR2(principal), intOut: khR2(intOut), dir};
}

function khNextEmi(p) {
  const t = p && p.terms;
  if(!t || !t.emi || !t.emiDay || t.status === 'cleared') return null;
  if(Math.abs(khBalance(p.id)) < 0.5) return null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  let d = new Date(today.getFullYear(), today.getMonth(), Math.min(28, Number(t.emiDay)));
  if(d < today) d = new Date(today.getFullYear(), today.getMonth() + 1, Math.min(28, Number(t.emiDay)));
  return {date: localDateStr(d), days: Math.round((d - today) / 86400000), amount: Number(t.emi)};
}

// ================================================================
// MIGRATION: old Loans + Receivables  ->  Khata (old data is kept untouched)
// ================================================================
function khNameKey(n) { return String(n || '').trim().toLowerCase().replace(/\s+/g, ' '); }

function khMigrateLegacy() {
  khEnsure();
  const byName = {};
  S.khataParties.forEach(p => { byName[khNameKey(p.name)] = p; });
  const getParty = (name, type, extra) => {
    const key = khNameKey(name) || 'unknown';
    let p = byName[key];
    if(!p) {
      p = Object.assign({id:uid(), name:String(name || 'Unknown').trim() || 'Unknown', phone:'', type, address:'', notes:'', openingBalance:0, openingDate:'', createdAt:new Date().toISOString(), legacy:true}, extra || {});
      S.khataParties.push(p); byName[key] = p;
    }
    return p;
  };
  const push = (p, e) => S.khataEntries.push(Object.assign({id:uid(), partyId:p.id, mode:'money', method:'', ref:'', note:'', createdAt:new Date().toISOString(), attachments:[], migrated:true}, e));
  const typeMap = {Bank:'Bank / Institution', Microfinance:'Bank / Institution', HBFC:'Bank / Institution', Person:'Lender', Informal:'Lender'};

  (S.loans || []).forEach(l => {
    const p = getParty(l.lender, typeMap[l.type] || 'Lender');
    if(p.type === 'Other' || p.type === 'Borrower') p.type = typeMap[l.type] || 'Lender';
    p.terms = {kind:'loan', category:l.category || 'Farm', loanType:l.type || '', rate:l.rate || 0, ratePeriod:'year', interestType:l.interestType || 'zero',
      tenure:l.tenure || 0, emi:l.emi || 0, emiDay:l.emiDay || null, startDate:l.startDate || '', dueDate:l.dueDate || '', collateral:l.collateral || '',
      principal:l.principal || 0, status:l.status || 'active',
      accrue: l.interestType === 'reducing' && (l.rate || 0) > 0, interestFrom: l.startDate || '', compound:false};
    if(l.notes) p.notes = (p.notes ? p.notes + '\n' : '') + l.notes;
    const start = l.startDate || todayStr();
    push(p, {date:start, sign:-1, mode:'money', amount:l.principal || 0, note:'Loan taken (moved from old Loans)', dueDate:l.dueDate || '', legacyLoanId:l.id});
    let interest = 0;
    if(l.interestType === 'flat') interest = (l.principal || 0) * (l.rate || 0) / 100 * (l.tenure || 12) / 12;
    else if(l.interestType === 'simple') interest = (l.principal || 0) * (l.rate || 0) * (l.tenure || 12) / (100 * 12);
    if(interest > 0) push(p, {date:start, sign:-1, mode:'interest', amount:Math.round(interest), note:`Interest on ${l.interestType} basis (moved from old Loans)`});
    let paid = 0;
    (S.repayments || []).filter(r => r.loanId === l.id).forEach(r => {
      paid += r.amount || 0;
      push(p, {date:r.date || start, sign:1, mode:'money', amount:r.amount || 0, note:r.note || 'Repayment', legacyRepaymentId:r.id});
    });
    if(l.status === 'cleared') {
      const left = (l.principal || 0) + Math.round(interest) - paid;
      if(left > 0.5) push(p, {date:todayStr(), sign:1, mode:'adjust', amount:Math.round(left), note:'Marked cleared in old Loans'});
    }
  });

  (S.receivables || []).forEach(r => {
    const p = getParty(r.borrower, 'Borrower');
    if(p.type === 'Other') p.type = 'Borrower';
    if(r.relationship && !p.notes) p.notes = r.relationship;
    const itype = String(r.interestType || '').toLowerCase();
    const start = r.date || todayStr();
    push(p, {date:start, sign:1, mode:'money', amount:r.principal || 0, note:`Money lent${r.purpose ? ' - ' + r.purpose : ''} (moved from old Receivables)`, dueDate:r.dueDate || '', legacyReceivableId:r.id});
    let interest = 0;
    if((r.rate || 0) > 0) {
      if(itype.includes('flat')) interest = r.principal * (r.rate / 100);
      else if(itype.includes('simple')) {
        const months = r.dueDate && r.date ? Math.max(1, Math.round((new Date(r.dueDate + 'T00:00:00') - new Date(r.date + 'T00:00:00')) / (86400000 * 30))) : 12;
        interest = r.principal * (r.rate / 100) * (months / 12);
      }
    }
    if(interest > 0) push(p, {date:start, sign:1, mode:'interest', amount:Math.round(interest), note:'Interest (moved from old Receivables)'});
    let got = 0;
    (S.receivablePayments || []).filter(x => x.receivableId === r.id).forEach(x => {
      got += x.amount || 0;
      push(p, {date:x.date || start, sign:-1, mode:'money', amount:x.amount || 0, note:x.note || 'Received', legacyReceiptId:x.id});
    });
    if(r.status === 'cleared') {
      const left = (r.principal || 0) + Math.round(interest) - got;
      if(left > 0.5) push(p, {date:todayStr(), sign:-1, mode:'adjust', amount:Math.round(left), note:'Marked cleared in old Receivables'});
    }
  });
}

function khRunMigration() {
  if(typeof S === 'undefined' || !S || !S.dataMeta) return;
  const m = S.dataMeta.migrations = S.dataMeta.migrations || {};
  if(m.khataV1) return;
  khMigrateLegacy();
  m.khataV1 = true;
  save();
}

// field renames reach the farm link stored on entries
function khRenameField(oldName, newName) {
  (S.khataEntries || []).forEach(e => { if(e.farm && Array.isArray(e.farm.fields)) e.farm.fields = e.farm.fields.map(f => f === oldName ? newName : f); });
}

// ================================================================
// UI HELPERS
// ================================================================
function khAgo(dateStr) {
  if(!dateStr) return 'No entries yet';
  const d = Math.round((new Date(todayStr() + 'T00:00:00') - new Date(dateStr + 'T00:00:00')) / 86400000);
  if(d <= 0) return 'Today';
  if(d === 1) return 'Yesterday';
  if(d < 30) return d + ' days ago';
  if(d < 365) return Math.round(d / 30) + ' months ago';
  return Math.round(d / 365) + ' yr ago';
}
function khLastDate(pid) { const e = khEntriesOf(pid); return e.length ? e[e.length - 1].date : ''; }
function khAvatarColor(name) {
  const colors = ['#2e7d32','#1565c0','#6a1b9a','#ef6c00','#00838f','#ad1457','#4e342e','#37474f'];
  let h = 0; String(name || '?').split('').forEach(c => { h = (h * 31 + c.charCodeAt(0)) >>> 0; });
  return colors[h % colors.length];
}
function khBalanceText(b) { return b > 0.5 ? "You'll get" : b < -0.5 ? "You'll give" : 'Settled'; }
function khBalanceColor(b) { return b > 0.5 ? 'var(--gm)' : b < -0.5 ? 'var(--rd)' : 'var(--g4)'; }
function khSign(e) { return e.sign < 0 ? -1 : 1; }
function khEntryTitle(e) {
  const g = e.sign > 0;
  const base = {
    money: g ? 'You gave money' : 'You got money',
    goods: g ? 'Sold / gave on credit' : 'Bought / got on credit',
    interest: g ? 'Interest (owed to you)' : 'Interest (you owe)',
    adjust: g ? 'Adjustment (+)' : 'Adjustment (-)',
  }[e.mode] || 'Entry';
  return e.item ? e.item : base;
}

// ================================================================
// KHATA HOME
// ================================================================
function khSetSearch(v) { khSearch = String(v || '').toLowerCase(); renderKhata(true); }
function khSetFilter(f) { khFilter = f; renderKhata(); }
function khSetType(v) { khTypeFilter = v; renderKhata(); }
function khSetSort(v) { khSort = v; renderKhata(); }

function renderKhata(keepFocus) {
  khEnsure();
  const t = khTotals();
  const sum = document.getElementById('kh-summary');
  if(sum) sum.innerHTML = `
    <div class="kh-sum">
      <div class="kh-sum-card" style="background:var(--gp)" onclick="khSetFilter('get')"><div class="kh-sum-l">You'll get</div><div class="kh-sum-v" style="color:var(--gm)">${fmtRs(t.get)}</div></div>
      <div class="kh-sum-card" style="background:var(--rl)" onclick="khSetFilter('give')"><div class="kh-sum-l">You'll give</div><div class="kh-sum-v" style="color:var(--rd)">${fmtRs(t.give)}</div></div>
      <div class="kh-sum-card" style="background:${t.net >= 0 ? 'var(--bll)' : 'var(--al)'}"><div class="kh-sum-l">Net</div><div class="kh-sum-v" style="color:${t.net >= 0 ? 'var(--bl)' : '#b26a00'}">${t.net < 0 ? '-' : ''}${fmtRs(Math.abs(t.net))}</div></div>
    </div>
    ${t.overdue > 0 ? `<div class="kh-over" onclick="khSetFilter('overdue')">⏰ ${fmtRs(t.overdue)} overdue across ${t.overdueParties} part${t.overdueParties > 1 ? 'ies' : 'y'} - tap to view</div>` : ''}`;
  const chips = [['all','All'],['get',"You'll get"],['give',"You'll give"],['overdue','Overdue'],['settled','Settled']];
  const f = document.getElementById('kh-filters');
  if(f) f.innerHTML = chips.map(([k, l]) => `<div class="fp ${khFilter === k ? 'active' : ''}" onclick="khSetFilter('${k}')">${l}</div>`).join('');
  const ts = document.getElementById('kh-type');
  if(ts) { ts.innerHTML = '<option value="all">All types</option>' + KH_TYPES.map(x => `<option value="${esc(x)}" ${khTypeFilter === x ? 'selected' : ''}>${esc(x)}</option>`).join(''); }
  const ss = document.getElementById('kh-sort'); if(ss) ss.value = khSort;

  let rows = S.khataParties.map(p => ({p, bal: khBalance(p.id), due: khDue(p.id), last: khLastDate(p.id)}));
  if(khFilter === 'get') rows = rows.filter(r => r.bal > 0.5);
  else if(khFilter === 'give') rows = rows.filter(r => r.bal < -0.5);
  else if(khFilter === 'overdue') rows = rows.filter(r => r.due.overdueAmt > 0);
  else if(khFilter === 'settled') rows = rows.filter(r => Math.abs(r.bal) <= 0.5);
  if(khTypeFilter !== 'all') rows = rows.filter(r => r.p.type === khTypeFilter);
  if(khSearch) rows = rows.filter(r => (r.p.name || '').toLowerCase().includes(khSearch) || (r.p.phone || '').includes(khSearch));
  const sorters = {
    amount: (a, b) => Math.abs(b.bal) - Math.abs(a.bal),
    name: (a, b) => (a.p.name || '').localeCompare(b.p.name || ''),
    recent: (a, b) => (b.last || '').localeCompare(a.last || ''),
    overdue: (a, b) => b.due.overdueAmt - a.due.overdueAmt || Math.abs(b.bal) - Math.abs(a.bal),
  };
  rows.sort(sorters[khSort] || sorters.amount);

  const list = document.getElementById('kh-list'); if(!list) return;
  if(!S.khataParties.length) {
    list.innerHTML = `<div class="kh-empty"><div style="font-size:46px">📒</div><div style="font-size:15px;font-weight:700;margin:8px 0 4px">Your khata is empty</div><div style="font-size:12px;color:var(--g4);line-height:1.6">Add the people you buy from, sell to, lend to or borrow from.<br>Every entry keeps a rolling balance for each person.</div><button class="btn-p" style="margin-top:14px" onclick="khOpenParty()">＋ Add first party</button></div>`;
    return;
  }
  if(!rows.length) { list.innerHTML = '<div class="kh-empty" style="font-size:13px;color:var(--g4)">No parties match this filter.</div>'; return; }
  list.innerHTML = rows.map(({p, bal, due, last}) => {
    const emi = khNextEmi(p);
    return `<div class="kh-row" onclick="khOpenPartyPage('${p.id}')">
      <div class="kh-av" style="background:${khAvatarColor(p.name)}">${esc((p.name || '?').trim().charAt(0).toUpperCase())}</div>
      <div class="kh-mid">
        <div class="kh-name">${esc(p.name)}</div>
        <div class="kh-sub">${esc(p.type || '')} - ${khAgo(last)}</div>
        ${due.overdueAmt > 0 ? `<span class="kh-badge kh-bad">Overdue ${fmtRs(due.overdueAmt)}${due.oldestOverdueDays ? ' - ' + due.oldestOverdueDays + 'd' : ''}</span>` : (due.nextDue ? `<span class="kh-badge">Due ${fmtDate(due.nextDue.date)}</span>` : '')}
        ${emi && emi.days <= 7 ? `<span class="kh-badge kh-warn">EMI ${fmtRs(emi.amount)} in ${emi.days}d</span>` : ''}
      </div>
      <div class="kh-amt"><div style="color:${khBalanceColor(bal)}">${Math.abs(bal) <= 0.5 ? '0' : fmtRs(Math.abs(bal))}</div><div class="kh-cap" style="color:${khBalanceColor(bal)}">${khBalanceText(bal)}</div></div>
    </div>`;
  }).join('');
}

// ================================================================
// PARTY PAGE (rolling ledger)
// ================================================================
function khOpenPartyPage(id) {
  khCurParty = id; khPeriod = 'all'; khFrom = ''; khTo = ''; khLedgerSearch = '';
  showPage('khata-party');
}

function khPeriodRange() {
  const now = new Date(); const y = now.getFullYear(), m = now.getMonth();
  if(khPeriod === 'month') return {from: localDateStr(new Date(y, m, 1)), to: ''};
  if(khPeriod === '30') return {from: localDateStr(new Date(Date.now() - 30 * 86400000)), to: ''};
  if(khPeriod === 'year') return {from: `${y}-01-01`, to: ''};
  if(khPeriod === 'custom') return {from: khFrom, to: khTo};
  return {from: '', to: ''};
}
function khSetPeriod(p) { khPeriod = p; renderKhataParty(); }
function khSetCustom(which, v) { if(which === 'from') khFrom = v; else khTo = v; renderKhataParty(); }
function khSetLedgerSearch(v) { khLedgerSearch = String(v || '').toLowerCase(); renderKhataParty(true); }

function khPeriodLabel() {
  const r = khPeriodRange();
  if(!r.from && !r.to) return 'All time';
  return `${r.from ? fmtDate(r.from) : 'Start'} to ${r.to ? fmtDate(r.to) : 'today'}`;
}

function renderKhataParty(keepFocus) {
  const p = khParty(khCurParty);
  const body = document.getElementById('kh-party-body');
  if(!body) return;
  if(!p) { showPage('khata'); return; }
  const nameEl = document.getElementById('kh-party-name'); if(nameEl) nameEl.textContent = p.name;
  const typeEl = document.getElementById('kh-party-type'); if(typeEl) typeEl.textContent = p.type || '';
  const bal = khBalance(p.id), due = khDue(p.id);
  const range = khPeriodRange();
  const led = khLedger(p.id, range);
  const intr = khInterestCalc(p.id);
  const emi = khNextEmi(p);
  const t = p.terms;
  let rows = led.rows;
  if(khLedgerSearch) rows = rows.filter(r => r.type === 'entry' && ((r.e.note || '') + ' ' + (r.e.item || '') + ' ' + (r.e.ref || '')).toLowerCase().includes(khLedgerSearch));
  const waPhone = khPhone(p.phone);
  const periodChips = [['all','All'],['month','This month'],['30','Last 30 days'],['year','This year'],['custom','Custom']];
  body.innerHTML = `
    <div class="kh-bal" style="border-color:${khBalanceColor(bal)}">
      <div class="kh-bal-l">${khBalanceText(bal)}</div>
      <div class="kh-bal-v" style="color:${khBalanceColor(bal)}">${fmtRs(Math.abs(bal))}</div>
      ${due.overdueAmt > 0 ? `<div class="kh-badge kh-bad" style="margin-top:6px">Overdue ${fmtRs(due.overdueAmt)}${due.oldestOverdueDays ? ' - oldest ' + due.oldestOverdueDays + ' days' : ''}</div>` : ''}
      ${due.nextDue && due.overdueAmt <= 0 ? `<div class="kh-badge" style="margin-top:6px">Next due ${fmtDate(due.nextDue.date)} - ${fmtRs(due.nextDue.amount)}</div>` : ''}
      <div class="kh-contact">
        ${p.phone ? `<a class="kh-cbtn" href="tel:${esc(p.phone)}">📞 Call</a>` : ''}
        ${waPhone ? `<button class="kh-cbtn" onclick="khWhatsAppMenu('${p.id}')">💬 WhatsApp</button>` : ''}
        <button class="kh-cbtn" onclick="khPartyMenu('${p.id}')">⋯ More</button>
      </div>
    </div>
    ${t && t.kind === 'loan' ? `<div class="kh-terms">
      <div style="font-weight:700;font-size:12px;margin-bottom:4px">🏦 Loan terms</div>
      <div class="kh-terms-grid">
        ${khAnnualRate(t) > 0 ? `<span>Rate</span><b>${t.rate}% per ${t.ratePeriod === 'month' ? 'month' : 'year'}</b>` : ''}
        ${t.emi ? `<span>EMI</span><b>${fmtRs(t.emi)}${t.emiDay ? ' on day ' + t.emiDay : ''}</b>` : ''}
        ${emi ? `<span>Next EMI</span><b>${fmtDate(emi.date)} (${emi.days === 0 ? 'today' : emi.days + ' d'})</b>` : ''}
        ${t.dueDate ? `<span>Final due</span><b>${fmtDate(t.dueDate)}</b>` : ''}
        ${t.collateral ? `<span>Security</span><b>${esc(t.collateral)}</b>` : ''}
        ${intr ? `<span>Principal left</span><b>${fmtRs(intr.principal)}</b><span>Interest unpaid</span><b>${fmtRs(intr.intOut)}</b>` : ''}
      </div></div>` : ''}
    ${intr && intr.amount > 0 ? `<div class="kh-int"><div><b>Interest accrued ${fmtRs(intr.amount)}</b><div style="font-size:11px;color:var(--g7)">${fmtDate(intr.from)} to today (${intr.days} days)</div></div><button class="btn-p" style="width:auto;padding:8px 14px;font-size:13px;margin:0" onclick="khAddInterest('${p.id}')">Add to ledger</button></div>` : ''}
    <div class="kh-actions">
      <button class="kh-act kh-gave" onclick="khOpenEntry('${p.id}', 1)">You gave<small>they owe you more</small></button>
      <button class="kh-act kh-got" onclick="khOpenEntry('${p.id}', -1)">You got<small>you owe them more</small></button>
    </div>
    <div class="kh-periods">${periodChips.map(([k, l]) => `<div class="fp ${khPeriod === k ? 'active' : ''}" onclick="khSetPeriod('${k}')">${l}</div>`).join('')}</div>
    ${khPeriod === 'custom' ? `<div style="display:flex;gap:8px;margin:6px 0"><input class="fi" type="date" value="${esc(khFrom)}" onchange="khSetCustom('from', this.value)"><input class="fi" type="date" value="${esc(khTo)}" onchange="khSetCustom('to', this.value)"></div>` : ''}
    <input class="fi" id="kh-ledger-search" placeholder="Search notes, items, reference" value="${esc(khLedgerSearch)}" oninput="khSetLedgerSearch(this.value)" style="margin:6px 0 8px">
    <div class="kh-table">
      <div class="kh-th"><span>Details</span><span>You gave</span><span>You got</span></div>
      ${led.brought !== null && !khLedgerSearch ? `<div class="kh-tr kh-bf"><div class="kh-d"><div class="kh-dt">Balance brought forward</div></div><span></span><span></span><div class="kh-bal-c" style="color:${khBalanceColor(led.brought)}">${fmtRs(Math.abs(led.brought))}<small>${khBalanceText(led.brought)}</small></div></div>` : ''}
      ${rows.length ? rows.slice().reverse().map(r => khRowHtml(r)).join('') : '<div class="kh-empty" style="font-size:13px;color:var(--g4)">No entries for this period.</div>'}
      <div class="kh-tr kh-tot"><div class="kh-d"><div class="kh-dt">Total (${esc(khPeriodLabel())})</div></div><span style="color:var(--rd)">${khMoney(led.totals.gave)}</span><span style="color:var(--gm)">${khMoney(led.totals.got)}</span></div>
    </div>`;
  if(keepFocus) { const s = document.getElementById('kh-ledger-search'); if(s) { s.focus(); const l = s.value.length; try { s.setSelectionRange(l, l); } catch(_) {} } }
}

function khRowHtml(r) {
  const bal = r.balance;
  if(r.type === 'opening') {
    return `<div class="kh-tr"><div class="kh-d"><div class="kh-dt">Opening balance</div><div class="kh-dm">${r.date ? fmtDate(r.date) : ''}</div></div>
      <span class="kh-g">${r.gave ? khMoney(r.gave) : ''}</span><span class="kh-r">${r.got ? khMoney(r.got) : ''}</span>
      <div class="kh-bal-c" style="color:${khBalanceColor(bal)}">${fmtRs(Math.abs(bal))}<small>${khBalanceText(bal)}</small></div></div>`;
  }
  const e = r.e;
  const chips = [
    e.mode === 'goods' ? '📦' : e.mode === 'interest' ? '％ interest' : e.mode === 'adjust' ? '± adjust' : '',
    e.method ? esc(e.method) : '',
    e.dueDate ? 'due ' + fmtDate(e.dueDate) : '',
    e.ref ? 'ref ' + esc(e.ref) : '',
    e.ledgerActivityId ? '🌾 in farm ledger' : '',
    (e.attachments || []).length ? '📎 ' + e.attachments.length : '',
  ].filter(Boolean);
  const qty = e.mode === 'goods' && e.qty ? ` - ${esc(e.qty)} ${esc(e.unit || '')}${e.rate ? ' @ ' + khMoney(e.rate) : ''}` : '';
  return `<div class="kh-tr" onclick="khOpenEntry('${e.partyId}', 0, '${e.id}')">
    <div class="kh-d"><div class="kh-dt">${esc(khEntryTitle(e))}${qty}</div>
      ${e.note ? `<div class="kh-dn">${esc(e.note)}</div>` : ''}
      <div class="kh-dm">${fmtDate(e.date)}${chips.length ? ' - ' + chips.join(' - ') : ''}</div></div>
    <span class="kh-g">${r.gave ? khMoney(r.gave) : ''}</span><span class="kh-r">${r.got ? khMoney(r.got) : ''}</span>
    <div class="kh-bal-c" style="color:${khBalanceColor(bal)}">${fmtRs(Math.abs(bal))}<small>${khBalanceText(bal)}</small></div></div>`;
}

// ================================================================
// PARTY FORM
// ================================================================
function khOpenParty(id) {
  khEditPartyId = id || null;
  const p = id ? khParty(id) : null;
  const t = p && p.terms || {};
  const ob = p ? khOpening(p) : 0;
  document.getElementById('generic-modal-title').textContent = id ? 'Edit party' : 'Add party';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Name</label><input class="fi" id="khp-name" value="${esc(p?.name || '')}" placeholder="e.g. Ali Traders, Chaudhry Sahib"></div>
    <div class="frow">
      <div class="fg"><label class="fl">Type</label><select class="fsel" id="khp-type">${KH_TYPES.map(x => `<option ${((p?.type) || 'Supplier') === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></div>
      <div class="fg"><label class="fl">Phone</label><input class="fi" id="khp-phone" type="tel" value="${esc(p?.phone || '')}" placeholder="03xx xxxxxxx"></div>
    </div>
    <div class="fg"><label class="fl">Address / notes</label><input class="fi" id="khp-notes" value="${esc(p?.notes || '')}" placeholder="optional"></div>
    <div style="background:var(--g1);border-radius:10px;padding:10px 12px;margin-bottom:10px">
      <div style="font-size:12px;font-weight:700;margin-bottom:6px">Opening balance (what was already pending)</div>
      <div class="frow">
        <div class="fg"><label class="fl">Amount (Rs)</label><input class="fi" id="khp-open" type="number" inputmode="decimal" value="${ob ? Math.abs(ob) : ''}" placeholder="0"></div>
        <div class="fg"><label class="fl">Who owes whom</label><select class="fsel" id="khp-opendir"><option value="1" ${ob > 0 ? 'selected' : ''}>They owe me</option><option value="-1" ${ob < 0 ? 'selected' : ''}>I owe them</option></select></div>
      </div>
      <div class="fg" style="margin-bottom:0"><label class="fl">As of date</label><input class="fi" id="khp-opendate" type="date" value="${esc(p?.openingDate || todayStr())}"></div>
    </div>
    <label style="display:flex;gap:8px;align-items:center;font-size:13px;font-weight:600;margin-bottom:8px;cursor:pointer"><input type="checkbox" id="khp-loan" ${t.kind === 'loan' ? 'checked' : ''} onchange="document.getElementById('khp-loanbox').style.display=this.checked?'block':'none'" style="width:18px;height:18px;accent-color:var(--gm)"> This is a loan (interest / EMI tracking)</label>
    <div id="khp-loanbox" style="display:${t.kind === 'loan' ? 'block' : 'none'};background:var(--al);border-radius:10px;padding:10px 12px;margin-bottom:10px">
      <div class="frow">
        <div class="fg"><label class="fl">Interest rate %</label><input class="fi" id="khp-rate" type="number" inputmode="decimal" value="${t.rate || ''}" placeholder="0 = interest free"></div>
        <div class="fg"><label class="fl">Per</label><select class="fsel" id="khp-rateper"><option value="year" ${t.ratePeriod !== 'month' ? 'selected' : ''}>Year</option><option value="month" ${t.ratePeriod === 'month' ? 'selected' : ''}>Month</option></select></div>
      </div>
      <label style="display:flex;gap:8px;align-items:center;font-size:12px;margin-bottom:8px;cursor:pointer"><input type="checkbox" id="khp-accrue" ${t.accrue ? 'checked' : ''} style="width:17px;height:17px;accent-color:var(--gm)"> Calculate interest automatically (you confirm before it is added)</label>
      <label style="display:flex;gap:8px;align-items:center;font-size:12px;margin-bottom:8px;cursor:pointer"><input type="checkbox" id="khp-compound" ${t.compound ? 'checked' : ''} style="width:17px;height:17px;accent-color:var(--gm)"> Interest on unpaid interest too (compound)</label>
      <div class="frow">
        <div class="fg"><label class="fl">Interest counted from</label><input class="fi" id="khp-ifrom" type="date" value="${esc(t.interestFrom || '')}"></div>
        <div class="fg"><label class="fl">Final due date</label><input class="fi" id="khp-due" type="date" value="${esc(t.dueDate || '')}"></div>
      </div>
      <div class="frow">
        <div class="fg"><label class="fl">EMI (Rs)</label><input class="fi" id="khp-emi" type="number" inputmode="decimal" value="${t.emi || ''}" placeholder="optional"></div>
        <div class="fg"><label class="fl">EMI day of month</label><input class="fi" id="khp-emiday" type="number" min="1" max="28" value="${t.emiDay || ''}" placeholder="e.g. 5"></div>
      </div>
      <div class="fg" style="margin-bottom:0"><label class="fl">Security / collateral</label><input class="fi" id="khp-coll" value="${esc(t.collateral || '')}" placeholder="optional"></div>
    </div>
    <button class="btn-p" onclick="khSaveParty()">💾 ${id ? 'Update' : 'Save'}</button>
    ${id ? `<button class="btn-s" style="color:var(--rd);border-color:#f5c6cb" onclick="khDeleteParty('${id}')">🗑 Delete party</button>` : ''}
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function khSaveParty() {
  khEnsure();
  const name = document.getElementById('khp-name').value.trim();
  if(!name) { toast('⚠️ Enter a name'); return; }
  const clash = S.khataParties.find(x => khNameKey(x.name) === khNameKey(name) && x.id !== khEditPartyId);
  if(clash && !confirm(`"${clash.name}" already exists. Create another party with the same name?`)) return;
  const prev = khEditPartyId ? khParty(khEditPartyId) : null;
  const dir = parseInt(document.getElementById('khp-opendir').value, 10) < 0 ? -1 : 1;
  const open = Math.abs(parseFloat(document.getElementById('khp-open').value) || 0);
  const isLoan = document.getElementById('khp-loan').checked;
  const rec = Object.assign({}, prev || {}, {
    id: prev ? prev.id : uid(), name,
    type: document.getElementById('khp-type').value,
    phone: document.getElementById('khp-phone').value.trim(),
    notes: document.getElementById('khp-notes').value.trim(),
    openingBalance: open * dir,
    openingDate: document.getElementById('khp-opendate').value || todayStr(),
    createdAt: prev ? prev.createdAt : new Date().toISOString(),
  });
  if(isLoan) {
    rec.terms = Object.assign({}, prev && prev.terms || {}, {
      kind:'loan',
      rate: parseFloat(document.getElementById('khp-rate').value) || 0,
      ratePeriod: document.getElementById('khp-rateper').value,
      accrue: document.getElementById('khp-accrue').checked,
      compound: document.getElementById('khp-compound').checked,
      interestFrom: document.getElementById('khp-ifrom').value || (prev && prev.terms && prev.terms.interestFrom) || todayStr(),
      dueDate: document.getElementById('khp-due').value,
      emi: parseFloat(document.getElementById('khp-emi').value) || 0,
      emiDay: parseInt(document.getElementById('khp-emiday').value, 10) || null,
      collateral: document.getElementById('khp-coll').value.trim(),
    });
  } else if(rec.terms) delete rec.terms;
  if(prev) { recordAuditTrail('khataParty', rec.id, 'update', prev, rec); S.khataParties = S.khataParties.map(x => x.id === rec.id ? rec : x); }
  else S.khataParties.push(rec);
  save(); closeGenericModal();
  toast(prev ? '✅ Party updated' : '✅ Party added');
  khEditPartyId = null;
  if(document.getElementById('page-khata-party')?.classList.contains('active')) { khCurParty = rec.id; renderKhataParty(); } else renderKhata();
  if(!prev) khOpenPartyPage(rec.id);
  renderDashIfActive();
}

function khDeleteParty(id) {
  const p = khParty(id); if(!p) return;
  const entries = khEntriesOf(id);
  const linked = entries.filter(e => e.ledgerActivityId).length;
  if(!confirm(`Delete ${p.name} and all ${entries.length} entries?${linked ? `\n\n${linked} linked farm ledger entries will be removed too.` : ''}\n\nThis cannot be undone. Export a statement first if you need a record.`)) return;
  entries.forEach(e => { if(e.ledgerActivityId) S.activities = S.activities.filter(a => a.id !== e.ledgerActivityId); });
  recordAuditTrail('khataParty', id, 'delete', p, null);
  S.khataEntries = S.khataEntries.filter(e => e.partyId !== id);
  S.khataParties = S.khataParties.filter(x => x.id !== id);
  save(); closeGenericModal(); khCurParty = null; showPage('khata'); toast('Party deleted'); renderDashIfActive();
}

function khPartyMenu(id) {
  const p = khParty(id); if(!p) return;
  const bal = khBalance(id);
  document.getElementById('generic-modal-title').textContent = p.name;
  const item = (icon, label, sub, fn) => `<div class="kh-menu" onclick="${fn}"><span style="font-size:20px">${icon}</span><div><div style="font-weight:700;font-size:14px">${label}</div><div style="font-size:11px;color:var(--g4)">${sub}</div></div></div>`;
  document.getElementById('generic-modal-body').innerHTML =
    item('📤', 'Export statement', 'PDF, Excel or CSV of this party', `khOpenExport('${id}')`) +
    item('💬', 'Share on WhatsApp', 'Send statement or payment reminder', `khWhatsAppMenu('${id}')`) +
    item('✏️', 'Edit party', 'Name, phone, opening balance, loan terms', `khOpenParty('${id}')`) +
    (p.terms && p.terms.accrue ? item('％', 'Add accrued interest', 'Calculate interest up to today', `khAddInterest('${id}')`) : '') +
    item('🗑', 'Delete party', `${khEntriesOf(id).length} entries - balance ${fmtRs(Math.abs(bal))}`, `khDeleteParty('${id}')`) +
    `<button class="btn-s" onclick="closeGenericModal()">Close</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

// ================================================================
// ENTRY FORM
// ================================================================
function khModeHint(sign, mode) {
  const g = sign > 0;
  return {
    money: g ? 'You paid or lent money. Balance moves in your favour (they owe you more, or you owe them less).' : 'You received or borrowed money. Balance moves against you (you owe them more, or they owe you less).',
    goods: g ? 'You sold or gave goods / service on credit. They owe you more.' : 'You bought or received goods / service on credit. You owe them more.',
    interest: g ? 'Interest they owe you.' : 'Interest you owe them.',
    adjust: g ? 'Correction that increases what they owe you.' : 'Discount or correction that reduces what they owe you.',
  }[mode];
}

function khOpenEntry(partyId, sign, entryId) {
  const p = khParty(partyId); if(!p) return;
  const e = entryId ? (S.khataEntries || []).find(x => x.id === entryId) : null;
  khEditEntryId = e ? e.id : null;
  khEntrySign = e ? khSign(e) : (sign < 0 ? -1 : 1);
  khEntryMode = e ? e.mode : 'money';
  khDraftPhotos = e ? (e.attachments || []).slice() : [];
  const f = (e && e.farm) || {};
  const fieldChecks = (S.fields || []).map(fl => `<label class="kh-chk"><input type="checkbox" class="kh-ff" value="${esc(fl.name)}" ${(f.fields || []).includes(fl.name) ? 'checked' : ''}> ${esc(fl.name)}</label>`).join('');
  document.getElementById('generic-modal-title').textContent = e ? 'Edit entry' : `${p.name}`;
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="kh-signs">
      <button id="kh-sg-gave" class="kh-sg" onclick="khSetSign(1)">You gave</button>
      <button id="kh-sg-got" class="kh-sg" onclick="khSetSign(-1)">You got</button>
    </div>
    <div class="kh-modes" id="kh-modes"></div>
    <div id="kh-hint" style="font-size:11px;color:var(--g4);margin:4px 0 10px;line-height:1.5"></div>
    <div id="kh-goods-box" style="display:none;background:var(--g1);border-radius:10px;padding:10px 12px;margin-bottom:10px">
      <div class="fg"><label class="fl">Item / service</label><input class="fi" id="kh-item" value="${esc(e?.item || '')}" placeholder="e.g. DAP fertilizer, diesel, labour"></div>
      <div class="kh-three">
        <div class="fg"><label class="fl">Quantity</label><input class="fi" id="kh-qty" type="number" inputmode="decimal" value="${e?.qty || ''}" oninput="khAutoAmount()"></div>
        <div class="fg"><label class="fl">Unit</label><input class="fi" id="kh-unit" value="${esc(e?.unit || '')}" placeholder="bag, kg, L, mnd"></div>
        <div class="fg"><label class="fl">Rate (Rs)</label><input class="fi" id="kh-rate" type="number" inputmode="decimal" value="${e?.rate || ''}" oninput="khAutoAmount()"></div>
      </div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Amount (Rs)</label><input class="fi" id="kh-amount" type="number" inputmode="decimal" value="${e ? e.amount : ''}" placeholder="0" style="font-size:20px;font-weight:800"></div>
      <div class="fg"><label class="fl">Date</label><input class="fi" id="kh-date" type="date" value="${esc(e?.date || todayStr())}"></div>
    </div>
    <div class="frow" id="kh-pay-row">
      <div class="fg" id="kh-method-wrap"><label class="fl">Paid by / via</label><select class="fsel" id="kh-method"><option value="">-</option>${KH_METHODS.map(m => `<option ${e?.method === m ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
      <div class="fg" id="kh-due-wrap"><label class="fl">Due date (optional)</label><input class="fi" id="kh-due" type="date" value="${esc(e?.dueDate || '')}"></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Note</label><input class="fi" id="kh-note" value="${esc(e?.note || '')}" placeholder="optional"></div>
      <div class="fg"><label class="fl">Reference / cheque no.</label><input class="fi" id="kh-ref" value="${esc(e?.ref || '')}"></div>
    </div>
    <div style="margin-bottom:10px">
      <div style="display:flex;align-items:center;gap:8px"><button class="btn-s" style="width:auto;margin:0;padding:8px 14px" onclick="document.getElementById('kh-photo').click()">📷 Bill photo</button><div id="kh-photos" class="attachment-preview"></div></div>
      <input class="hidden" id="kh-photo" type="file" accept="image/*" multiple onchange="khAddPhotos(this.files)">
    </div>
    <div id="kh-farm-box" style="display:none;background:var(--gp);border-radius:10px;padding:10px 12px;margin-bottom:10px">
      <label style="display:flex;gap:8px;align-items:center;font-size:13px;font-weight:700;cursor:pointer"><input type="checkbox" id="kh-farm-on" ${f.on ? 'checked' : ''} onchange="khToggleFarm()" style="width:18px;height:18px;accent-color:var(--gm)"><span id="kh-farm-label">Also record in the farm ledger</span></label>
      <div id="kh-farm-fields" style="display:${f.on ? 'block' : 'none'};margin-top:8px">
        <div class="frow" id="kh-farm-typerow"><div class="fg"><label class="fl">Expense type</label><select class="fsel" id="kh-farm-type">${KH_FARM_TYPES.map(x => `<option ${(f.type || 'Expense') === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
          <div class="fg"><label class="fl">Paid by (for partner split)</label><select class="fsel" id="kh-farm-paidby">${[['owner','You'],['partner','Partner'],['split','Split']].map(([v, l]) => `<option value="${v}" ${(f.paidBy || 'owner') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
        <div class="fg"><label class="fl">Fields</label><div class="kh-chks">${fieldChecks || '<span style="font-size:12px;color:var(--g4)">No fields added yet</span>'}</div></div>
        <div class="frow">
          <div class="fg"><label class="fl">Crop</label><select class="fsel" id="kh-farm-crop"><option value="">-</option>${(S.crops || []).map(c => `<option ${f.crop === c.name ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
          <div class="fg"><label class="fl">Crop cycle</label><select class="fsel" id="kh-farm-cycle"><option value="">Auto match</option>${(S.cycles || []).map(c => `<option value="${c.id}" ${(!f.cycleAuto && f.cycleId === c.id) ? 'selected' : ''}>${esc(c.emoji || '')} ${esc(c.crop)} - ${esc((c.fields || []).join('+'))}</option>`).join('')}</select></div>
        </div>
        <div style="font-size:11px;color:var(--g4);line-height:1.5">Costs or sales count in crop profit on this entry's date. Paying the party later only settles the balance, so nothing is counted twice.</div>
      </div>
    </div>
    <button class="btn-p" id="kh-save" onclick="khSaveEntry(false)">💾 Save</button>
    ${e ? '' : '<button class="btn-s" onclick="khSaveEntry(true)">Save & add another</button>'}
    ${e ? `<button class="btn-s" style="color:var(--rd);border-color:#f5c6cb" onclick="khDeleteEntry('${e.id}')">🗑 Delete entry</button>` : ''}
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').dataset.khParty = partyId;
  document.getElementById('generic-modal').classList.remove('hidden');
  khRefreshEntryForm();
  khRenderPhotos();
}

function khSetSign(s) { khEntrySign = s < 0 ? -1 : 1; khRefreshEntryForm(); }
function khSetMode(m) { khEntryMode = m; khRefreshEntryForm(); }

function khRefreshEntryForm() {
  const g = khEntrySign > 0;
  const gb = document.getElementById('kh-sg-gave'), tb = document.getElementById('kh-sg-got');
  if(gb) { gb.className = 'kh-sg' + (g ? ' kh-sg-gave-on' : ''); }
  if(tb) { tb.className = 'kh-sg' + (!g ? ' kh-sg-got-on' : ''); }
  const labels = {
    money: g ? 'Paid / lent money' : 'Got / borrowed money',
    goods: g ? 'Sold on credit' : 'Bought on credit',
    interest: 'Interest', adjust: g ? 'Adjustment +' : 'Discount / adj -',
  };
  const modes = document.getElementById('kh-modes');
  if(modes) modes.innerHTML = ['money','goods','interest','adjust'].map(m => `<div class="fp ${khEntryMode === m ? 'active' : ''}" onclick="khSetMode('${m}')">${labels[m]}</div>`).join('');
  const hint = document.getElementById('kh-hint'); if(hint) hint.textContent = khModeHint(khEntrySign, khEntryMode);
  const goods = khEntryMode === 'goods';
  const gbx = document.getElementById('kh-goods-box'); if(gbx) gbx.style.display = goods ? 'block' : 'none';
  const mw = document.getElementById('kh-method-wrap'); if(mw) mw.style.display = khEntryMode === 'money' ? '' : 'none';
  const dw = document.getElementById('kh-due-wrap'); if(dw) dw.style.display = (khEntryMode === 'interest' || khEntryMode === 'adjust') ? 'none' : '';
  const fb = document.getElementById('kh-farm-box'); if(fb) fb.style.display = goods ? 'block' : 'none';
  const lab = document.getElementById('kh-farm-label'); if(lab) lab.textContent = g ? 'Also record as a farm sale (revenue)' : 'Also record as a farm expense';
  const tr = document.getElementById('kh-farm-typerow'); if(tr) { const ty = document.getElementById('kh-farm-type'); if(ty) ty.parentElement.style.display = g ? 'none' : ''; }
}

function khAutoAmount() {
  const q = parseFloat(document.getElementById('kh-qty').value) || 0, r = parseFloat(document.getElementById('kh-rate').value) || 0;
  if(q > 0 && r > 0) document.getElementById('kh-amount').value = Math.round(q * r * 100) / 100;
}
function khToggleFarm() { document.getElementById('kh-farm-fields').style.display = document.getElementById('kh-farm-on').checked ? 'block' : 'none'; }

async function khAddPhotos(files) {
  try { for(const f of Array.from(files || [])) khDraftPhotos.push(await imageFileToAttachment(f)); khRenderPhotos(); }
  catch(e) { toast('Photo attach failed: ' + e.message); }
}
function khRemovePhoto(id) { khDraftPhotos = khDraftPhotos.filter(a => a.id !== id); khRenderPhotos(); }
function khRenderPhotos() {
  const el = document.getElementById('kh-photos'); if(!el) return;
  el.innerHTML = khDraftPhotos.map(a => `<div class="attachment-chip"><img class="attachment-thumb" src="${esc(a.dataUrl)}" alt=""><button class="attachment-remove" onclick="event.preventDefault();khRemovePhoto('${a.id}')">x</button></div>`).join('');
}

function khSaveEntry(addAnother) {
  khEnsure();
  const partyId = document.getElementById('generic-modal').dataset.khParty;
  const p = khParty(partyId); if(!p) return;
  const amount = khR2(parseFloat(document.getElementById('kh-amount').value));
  if(!(amount > 0)) { toast('⚠️ Enter an amount'); return; }
  const date = document.getElementById('kh-date').value || todayStr();
  const prev = khEditEntryId ? S.khataEntries.find(x => x.id === khEditEntryId) : null;
  if(!prev && S.khataEntries.some(x => x.partyId === partyId && x.date === date && x.amount === amount && khSign(x) === khEntrySign && x.mode === khEntryMode) &&
     !confirm('An identical entry (same day, amount and type) already exists for this party. Add it again?')) return;
  const goods = khEntryMode === 'goods';
  const farmOn = goods && document.getElementById('kh-farm-on').checked;
  let farm = null;
  if(farmOn) {
    const fields = [...document.querySelectorAll('.kh-ff:checked')].map(x => x.value);
    if(!fields.length) { toast('⚠️ Select the field(s) for the farm ledger entry'); return; }
    const cyc = document.getElementById('kh-farm-cycle').value;
    farm = {on:true, type: khEntrySign > 0 ? 'Sale' : document.getElementById('kh-farm-type').value, fields,
      crop: document.getElementById('kh-farm-crop').value, cycleId: cyc, cycleAuto: !cyc, paidBy: document.getElementById('kh-farm-paidby').value || 'owner'};
  }
  const entry = Object.assign({}, prev || {}, {
    id: prev ? prev.id : uid(), partyId, date, sign: khEntrySign, mode: khEntryMode, amount,
    note: document.getElementById('kh-note').value.trim(), ref: document.getElementById('kh-ref').value.trim(),
    item: goods ? document.getElementById('kh-item').value.trim() : '',
    qty: goods ? (parseFloat(document.getElementById('kh-qty').value) || '') : '',
    unit: goods ? document.getElementById('kh-unit').value.trim() : '',
    rate: goods ? (parseFloat(document.getElementById('kh-rate').value) || '') : '',
    method: khEntryMode === 'money' ? document.getElementById('kh-method').value : '',
    dueDate: (khEntryMode === 'interest' || khEntryMode === 'adjust') ? '' : document.getElementById('kh-due').value,
    attachments: khDraftPhotos.slice(),
    farm, createdAt: prev ? prev.createdAt : new Date().toISOString(), updatedAt: new Date().toISOString(),
  });
  if(prev) { recordAuditTrail('khataEntry', entry.id, 'update', prev, entry); S.khataEntries = S.khataEntries.map(x => x.id === entry.id ? entry : x); }
  else S.khataEntries.push(entry);
  khUpsertFarmActivity(entry, p);
  S.khataEntries = S.khataEntries.map(x => x.id === entry.id ? entry : x);
  refreshCycleHarvestState && refreshCycleHarvestState();
  save();
  toast(prev ? '✅ Entry updated' : '✅ Entry saved');
  if(addAnother) { khOpenEntry(partyId, khEntrySign); return; }
  closeGenericModal(); khEditEntryId = null;
  if(document.getElementById('page-khata-party')?.classList.contains('active')) renderKhataParty(); else renderKhata();
  renderDashIfActive(); renderLedgerDerivedViewsIfActive();
}

function khDeleteEntry(id) {
  const e = S.khataEntries.find(x => x.id === id); if(!e) return;
  if(!confirm(`Delete this entry of ${fmtRs(e.amount)}?${e.ledgerActivityId ? '\n\nThe linked farm ledger entry will be removed too.' : ''}`)) return;
  if(e.ledgerActivityId) S.activities = S.activities.filter(a => a.id !== e.ledgerActivityId);
  recordAuditTrail('khataEntry', id, 'delete', e, null);
  S.khataEntries = S.khataEntries.filter(x => x.id !== id);
  refreshCycleHarvestState && refreshCycleHarvestState();
  save(); closeGenericModal(); khEditEntryId = null;
  if(document.getElementById('page-khata-party')?.classList.contains('active')) renderKhataParty(); else renderKhata();
  toast('Entry deleted'); renderDashIfActive(); renderLedgerDerivedViewsIfActive();
}

// ---------- link to the farm ledger (crop cost / revenue) ----------
function khUpsertFarmActivity(entry, party) {
  const f = entry.farm;
  const existingId = entry.ledgerActivityId;
  if(!f || !f.on) {
    if(existingId) S.activities = S.activities.filter(a => a.id !== existingId);
    entry.ledgerActivityId = '';
    return;
  }
  const id = existingId || uid();
  const explicit = f.cycleAuto ? '' : (f.cycleId || '');
  const cycleId = inferCycleId(f.fields, f.crop, entry.date, explicit);
  const op = arrangementOwnerPct(cycleId, f.fields, f.crop, entry.date);
  const act = {
    id, type: entry.sign > 0 ? 'Sale' : (f.type || 'Expense'), fields: f.fields.slice(), crop: f.crop || '', cycleId,
    amount: entry.amount, unit: 'Rs', date: entry.date,
    note: `${party.name}${entry.item ? ': ' + entry.item : ''}${entry.note ? ' - ' + entry.note : ''}`,
    ownerPct: op, partnerPct: 100 - op, laborPartnerOnly: false, laborOwnerOnly: false,
    paidBy: f.paidBy || 'owner', vendor: party.name, source: 'khata', sourceId: entry.id,
  };
  syncCycleFromActivity(act);
  if(S.activities.some(a => a.id === id)) S.activities = S.activities.map(a => a.id === id ? Object.assign({}, a, act) : a);
  else S.activities.unshift(act);
  entry.ledgerActivityId = id;
  f.cycleId = explicit; // keep an explicit pick; auto stays auto
}

// ---------- interest ----------
function khAddInterest(pid) {
  const p = khParty(pid); if(!p) return;
  const c = khInterestCalc(pid);
  if(!c || c.amount <= 0) { toast('No interest to add yet'); return; }
  if(!confirm(`Add interest of ${fmtRs(c.amount)} (${fmtDate(c.from)} to today, ${c.days} days) to ${p.name}'s ledger?`)) return;
  const rate = khAnnualRate(p.terms);
  S.khataEntries.push({id:uid(), partyId:pid, date:todayStr(), sign:c.dir, mode:'interest', amount:c.amount, method:'', ref:'', dueDate:'', attachments:[],
    note:`Interest ${p.terms.rate}% per ${p.terms.ratePeriod === 'month' ? 'month' : 'year'} on ${fmtRs(c.principal)} (${fmtDate(c.from)} to ${fmtDate(c.to)})`, createdAt:new Date().toISOString(), auto:true});
  p.terms.interestFrom = c.to;
  save(); closeGenericModal();
  if(document.getElementById('page-khata-party')?.classList.contains('active')) renderKhataParty(); else renderKhata();
  toast('✅ Interest added');
}

// ================================================================
// WHATSAPP / SHARE
// ================================================================
function khPhone(raw) {
  let d = String(raw || '').replace(/[^\d+]/g, '');
  if(!d) return '';
  d = d.replace(/^\+/, '');
  if(d.startsWith('00')) d = d.slice(2);
  if(d.startsWith('0')) d = '92' + d.slice(1);
  return d.length >= 11 ? d : '';
}
function khFarmName() { return (typeof FARM_SETTINGS !== 'undefined' && FARM_SETTINGS.get('farmName')) || 'Farm'; }

function khMessage(pid, kind) {
  const p = khParty(pid); const bal = khBalance(pid); const due = khDue(pid);
  const today = fmtDate(todayStr());
  if(kind === 'reminder') {
    return `Assalam o Alaikum ${p.name} sahib,\nHamare hisaab ke mutabiq ${today} tak aap ke zimme Rs ${khMoney(bal)} baqaya hain.${due.overdueAmt > 0 ? `\n(Is mein se Rs ${khMoney(due.overdueAmt)} ki muddat guzar chuki hai.)` : ''}\nBarae meharbani jald ada farma dein. Shukriya.\n- ${khFarmName()}`;
  }
  const last = khEntriesOf(pid).slice(-10).reverse();
  const lines = last.map(e => `${fmtDate(e.date)}  ${khEntryTitle(e)}  ${e.sign > 0 ? '+' : '-'}Rs ${khMoney(e.amount)}`);
  const verdict = bal > 0.5 ? `Aap ke zimme / You owe: *Rs ${khMoney(bal)}*` : bal < -0.5 ? `Humare zimme / We owe you: *Rs ${khMoney(bal)}*` : '*Hisaab barabar / Account settled*';
  return `*Hisaab / Statement*\n${khFarmName()}\nParty: ${p.name}\nDate: ${today}\n\n${lines.length ? 'Recent entries:\n' + lines.join('\n') + '\n\n' : ''}${verdict}`;
}

function khWhatsAppMenu(pid, kind) {
  const p = khParty(pid); if(!p) return;
  const bal = khBalance(pid);
  kind = kind || (bal > 0.5 ? 'reminder' : 'statement');
  document.getElementById('generic-modal-title').textContent = `Message ${p.name}`;
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="kh-periods" style="margin-bottom:8px">
      <div class="fp ${kind === 'statement' ? 'active' : ''}" onclick="khWhatsAppMenu('${pid}','statement')">Statement</div>
      ${bal > 0.5 ? `<div class="fp ${kind === 'reminder' ? 'active' : ''}" onclick="khWhatsAppMenu('${pid}','reminder')">Payment reminder</div>` : ''}
    </div>
    <textarea class="fi" id="kh-msg" rows="10" style="resize:vertical">${esc(khMessage(pid, kind))}</textarea>
    <button class="btn-p" style="margin-top:10px" onclick="khSendWhatsApp('${pid}')">💬 Open WhatsApp</button>
    <button class="btn-s" onclick="khCopyMessage()">📋 Copy text</button>
    <button class="btn-s" onclick="khOpenExport('${pid}')">📤 Send a PDF statement instead</button>
    <button class="btn-s" onclick="closeGenericModal()">Close</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}
function khSendWhatsApp(pid) {
  const p = khParty(pid); const text = document.getElementById('kh-msg').value;
  const phone = khPhone(p && p.phone);
  window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, '_blank');
}
function khCopyMessage() {
  const t = document.getElementById('kh-msg').value;
  if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(() => toast('Copied'), () => toast('Copy failed'));
  else { const el = document.getElementById('kh-msg'); el.select(); try { document.execCommand('copy'); toast('Copied'); } catch(_) { toast('Copy failed'); } }
}

// ================================================================
// EXPORT (PDF / Excel / CSV)
// ================================================================
let khExportParty = '';
function khOpenExport(pid) {
  khEnsure();
  khExportParty = pid || '';
  document.getElementById('generic-modal-title').textContent = pid ? `Export: ${khParty(pid).name}` : 'Export khata';
  const partyOpts = S.khataParties.map(p => `<option value="${p.id}" ${p.id === pid ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">What to export</label>
      <select class="fsel" id="khx-scope" onchange="document.getElementById('khx-partywrap').style.display=this.value==='statement'?'block':'none'">
        <option value="statement" ${pid ? 'selected' : ''}>One party statement (running balance)</option>
        <option value="summary" ${pid ? '' : 'selected'}>All parties - balances summary</option>
        <option value="entries">All entries - every transaction</option>
      </select></div>
    <div class="fg" id="khx-partywrap" style="display:${pid ? 'block' : 'none'}"><label class="fl">Party</label><select class="fsel" id="khx-party">${partyOpts}</select></div>
    <div class="fg"><label class="fl">Period</label>
      <select class="fsel" id="khx-period" onchange="document.getElementById('khx-custom').style.display=this.value==='custom'?'flex':'none'">
        <option value="all">All time</option><option value="month">This month</option><option value="30">Last 30 days</option><option value="year">This year</option><option value="custom">Custom dates</option>
      </select></div>
    <div id="khx-custom" style="display:none;gap:8px;margin-bottom:10px"><input class="fi" type="date" id="khx-from"><input class="fi" type="date" id="khx-to"></div>
    <div style="font-size:11px;color:var(--g4);margin-bottom:10px;line-height:1.5">The file is saved to Documents and the share sheet opens so you can send it on WhatsApp or Drive. Urdu names show correctly in Excel/CSV; PDF supports English letters only.</div>
    <button class="btn-p" onclick="khDoExport('pdf')">📄 PDF</button>
    <button class="btn-s" onclick="khDoExport('xlsx')">📊 Excel (.xlsx)</button>
    <button class="btn-s" onclick="khDoExport('csv')">🧾 CSV</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function khExportRange() {
  const v = document.getElementById('khx-period').value;
  const now = new Date(); const y = now.getFullYear(), m = now.getMonth();
  if(v === 'month') return {from: localDateStr(new Date(y, m, 1)), to: ''};
  if(v === '30') return {from: localDateStr(new Date(Date.now() - 30 * 86400000)), to: ''};
  if(v === 'year') return {from: `${y}-01-01`, to: ''};
  if(v === 'custom') return {from: document.getElementById('khx-from').value, to: document.getElementById('khx-to').value};
  return {from: '', to: ''};
}
const khRangeText = r => (!r.from && !r.to) ? 'All time' : `${r.from ? fmtDate(r.from) : 'Start'} to ${r.to ? fmtDate(r.to) : fmtDate(todayStr())}`;
const khInRange = (d, r) => (!r.from || (d || '') >= r.from) && (!r.to || (d || '') <= r.to);

function khStatusText(b) { return b > 0.5 ? "You'll get" : b < -0.5 ? "You'll give" : 'Settled'; }

// each builder returns {title, subtitle, meta:[[k,v]], head, rows (display strings), raw (numbers for Excel), widths, align, foot, wrapCol}
function khBuildStatement(pid, range) {
  const p = khParty(pid); const led = khLedger(pid, range);
  const head = ['Date','Details','Reference','Method','You gave','You got','Balance'];
  const rows = [], raw = [];
  if(led.brought !== null) { rows.push(['', 'Balance brought forward', '', '', '', '', `${khMoney(led.brought)} ${khStatusText(led.brought)}`]); raw.push(['', 'Balance brought forward', '', '', '', '', led.brought]); }
  led.rows.forEach(r => {
    const e = r.e;
    const det = r.type === 'opening' ? 'Opening balance' : [khEntryTitle(e) + (e.mode === 'goods' && e.qty ? ` (${e.qty} ${e.unit || ''}${e.rate ? ' @ ' + e.rate : ''})` : ''), e.note].filter(Boolean).join(' - ');
    const date = r.date || '';
    rows.push([date ? fmtDate(date) : '', det, e ? e.ref || '' : '', e ? e.method || '' : '', r.gave ? khMoney(r.gave) : '', r.got ? khMoney(r.got) : '', `${khMoney(r.balance)} ${khStatusText(r.balance)}`]);
    raw.push([date, det, e ? e.ref || '' : '', e ? e.method || '' : '', r.gave || '', r.got || '', r.balance]);
  });
  const foot = ['', 'Total', '', '', khMoney(led.totals.gave), khMoney(led.totals.got), `${khMoney(led.closing)} ${khStatusText(led.closing)}`];
  return {title: `Statement - ${p.name}`, subtitle: khRangeText(range),
    meta: [['Party', p.name], ['Type', p.type || ''], ['Phone', p.phone || ''], ['Period', khRangeText(range)], ['Closing balance', `Rs ${khMoney(led.closing)} (${khStatusText(led.closing)})`]],
    head, rows, raw, foot, rawFoot: ['', 'Total', '', '', led.totals.gave, led.totals.got, led.closing],
    widths: [24, 70, 24, 22, 22, 22, 34], align: ['l','l','l','l','r','r','r'], wrapCol: 1, balanceNote: "Balance: + you'll get / - you'll give", filename: `khata-${p.name}`};
}

function khBuildSummary() {
  const head = ['Party','Type','Phone','Balance','Status','Overdue','Last entry','Entries'];
  const rows = [], raw = [];
  let get = 0, give = 0;
  S.khataParties.slice().sort((a, b) => Math.abs(khBalance(b.id)) - Math.abs(khBalance(a.id))).forEach(p => {
    const b = khBalance(p.id), d = khDue(p.id), last = khLastDate(p.id);
    if(b > 0) get += b; else give += -b;
    rows.push([p.name, p.type || '', p.phone || '', khMoney(b), khStatusText(b), d.overdueAmt ? khMoney(d.overdueAmt) : '', last ? fmtDate(last) : '', String(khEntriesOf(p.id).length)]);
    raw.push([p.name, p.type || '', p.phone || '', b, khStatusText(b), d.overdueAmt || '', last, khEntriesOf(p.id).length]);
  });
  return {title: 'Khata - all parties', subtitle: `As of ${fmtDate(todayStr())}`,
    meta: [["You'll get", 'Rs ' + khMoney(get)], ["You'll give", 'Rs ' + khMoney(give)], ['Net', `Rs ${khMoney(get - give)} (${get - give >= 0 ? "you'll get" : "you'll give"})`]],
    head, rows, raw, foot: ['Total', '', '', khMoney(get - give), '', '', '', ''], rawFoot: ['Total', '', '', get - give, '', '', '', ''],
    widths: [58, 36, 32, 28, 26, 26, 30, 18], align: ['l','l','l','r','l','r','l','r'], wrapCol: 0, filename: 'khata-all-parties', landscape: true};
}

function khBuildEntries(range) {
  const head = ['Date','Party','Type','Details','Mode','You gave','You got','Method','Reference','Due date','Farm ledger','Note'];
  const rows = [], raw = [];
  let gave = 0, got = 0;
  khSortEntries(S.khataEntries.filter(e => khInRange(e.date, range))).forEach(e => {
    const p = khParty(e.partyId); if(!p) return;
    const g = e.sign > 0 ? e.amount : 0, t = e.sign < 0 ? e.amount : 0;
    gave += g; got += t;
    const det = khEntryTitle(e) + (e.mode === 'goods' && e.qty ? ` (${e.qty} ${e.unit || ''}${e.rate ? ' @ ' + e.rate : ''})` : '');
    const farm = e.farm && e.farm.on ? `${e.sign > 0 ? 'Sale' : e.farm.type} - ${(e.farm.fields || []).join('+')}` : '';
    rows.push([fmtDate(e.date), p.name, p.type || '', det, KH_MODE_LABEL[e.mode] || e.mode, g ? khMoney(g) : '', t ? khMoney(t) : '', e.method || '', e.ref || '', e.dueDate ? fmtDate(e.dueDate) : '', farm, e.note || '']);
    raw.push([e.date, p.name, p.type || '', det, KH_MODE_LABEL[e.mode] || e.mode, g || '', t || '', e.method || '', e.ref || '', e.dueDate || '', farm, e.note || '']);
  });
  return {title: 'Khata - all entries', subtitle: khRangeText(range),
    meta: [['Period', khRangeText(range)], ['Entries', String(rows.length)], ['You gave', 'Rs ' + khMoney(gave)], ['You got', 'Rs ' + khMoney(got)]],
    head, rows, raw, foot: ['Total', '', '', '', '', khMoney(gave), khMoney(got), '', '', '', '', ''], rawFoot: ['Total', '', '', '', '', gave, got, '', '', '', '', ''],
    widths: [22, 40, 30, 52, 24, 22, 22, 22, 22, 22, 36, 40], align: ['l','l','l','l','l','r','r','l','l','l','l','l'], wrapCol: 3, filename: 'khata-all-entries', landscape: true};
}

function khCsv(t) {
  const q = v => { const s = String(v === null || v === undefined ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const lines = [[t.title], [t.subtitle], ...t.meta.map(m => [m[0], m[1]]), [], t.head, ...t.raw, t.rawFoot || t.foot];
  return '\uFEFF' + lines.map(r => r.map(q).join(',')).join('\r\n');
}

function khXlsx(t, extraSheets) {
  if(typeof XLSX === 'undefined') throw new Error('Excel library not loaded yet - try again');
  const aoa = [[t.title], [t.subtitle], [], ...t.meta.map(m => [m[0], m[1]]), [], t.head, ...t.raw, t.rawFoot || t.foot];
  if(t.balanceNote) aoa.push([], [t.balanceNote]);
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = t.widths.map(w => ({wch: Math.max(10, Math.round(w * 0.6))}));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Khata');
  (extraSheets || []).forEach(s => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([s.head, ...s.raw]), s.name));
  const out = XLSX.write(wb, {bookType:'xlsx', type:'array'});
  return new Blob([out], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}

const khAscii = s => String(s === null || s === undefined ? '' : s).replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '?');

function khPdf(t) {
  if(typeof window.jspdf === 'undefined') throw new Error('PDF library not loaded yet - try again');
  const {jsPDF} = window.jspdf;
  const doc = new jsPDF({orientation: t.landscape ? 'landscape' : 'portrait', unit:'mm', format:'a4'});
  const pageW = doc.internal.pageSize.getWidth(), pageH = doc.internal.pageSize.getHeight();
  const margin = 10, usable = pageW - margin * 2;
  const total = t.widths.reduce((a, b) => a + b, 0);
  const widths = t.widths.map(w => w / total * usable);
  const drawHeader = (first) => {
    let y = margin;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(27, 94, 32);
    doc.text(khAscii(khFarmName()), margin, y + 4);
    doc.setFontSize(11); doc.setTextColor(30, 30, 30);
    doc.text(khAscii(t.title), margin, y + 10);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(100, 100, 100);
    doc.text(khAscii(t.subtitle) + '   |   Generated ' + fmtDate(todayStr()), margin, y + 15);
    y += 19;
    if(first) {
      doc.setFillColor(245, 247, 245); doc.roundedRect(margin, y, usable, 6 + t.meta.length * 5, 2, 2, 'F');
      doc.setFontSize(9);
      t.meta.forEach((m, i) => { doc.setFont('helvetica', 'bold'); doc.setTextColor(60, 60, 60); doc.text(khAscii(m[0]) + ':', margin + 3, y + 6 + i * 5); doc.setFont('helvetica', 'normal'); doc.setTextColor(20, 20, 20); doc.text(khAscii(m[1]), margin + 40, y + 6 + i * 5); });
      y += 10 + t.meta.length * 5;
    }
    return y;
  };
  const drawHead = y => {
    doc.setFillColor(46, 125, 50); doc.rect(margin, y, usable, 7, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(255, 255, 255);
    let x = margin;
    t.head.forEach((h, i) => { const a = t.align[i]; doc.text(khAscii(h), a === 'r' ? x + widths[i] - 1.5 : x + 1.5, y + 4.8, {align: a === 'r' ? 'right' : 'left'}); x += widths[i]; });
    return y + 7;
  };
  let y = drawHeader(true);
  y = drawHead(y);
  const drawRow = (cells, opts) => {
    doc.setFont('helvetica', opts && opts.bold ? 'bold' : 'normal'); doc.setFontSize(8.5);
    const wrap = doc.splitTextToSize(khAscii(cells[t.wrapCol] || ''), widths[t.wrapCol] - 3);
    const lines = Math.max(1, Math.min(4, wrap.length));
    const h = Math.max(6.5, lines * 4 + 2.5);
    if(y + h > pageH - 14) { doc.addPage(); y = drawHeader(false); y = drawHead(y); }
    if(opts && opts.fill) { doc.setFillColor(...opts.fill); doc.rect(margin, y, usable, h, 'F'); }
    let x = margin;
    cells.forEach((c, i) => {
      const a = t.align[i];
      doc.setTextColor(30, 30, 30);
      if(i === t.wrapCol) doc.text(wrap.slice(0, 4), x + 1.5, y + 4.4);
      else {
        const txt = doc.splitTextToSize(khAscii(c), widths[i] - 3)[0] || '';
        doc.text(txt, a === 'r' ? x + widths[i] - 1.5 : x + 1.5, y + 4.4, {align: a === 'r' ? 'right' : 'left'});
      }
      x += widths[i];
    });
    doc.setDrawColor(225, 225, 225); doc.line(margin, y + h, margin + usable, y + h);
    y += h;
  };
  t.rows.forEach((r, i) => drawRow(r, {fill: i % 2 ? [250, 250, 250] : null}));
  drawRow(t.foot, {bold:true, fill:[232, 245, 233]});
  if(t.balanceNote) { doc.setFont('helvetica', 'italic'); doc.setFontSize(8); doc.setTextColor(110, 110, 110); doc.text(khAscii(t.balanceNote), margin, y + 5); }
  const pages = doc.getNumberOfPages();
  for(let i = 1; i <= pages; i++) { doc.setPage(i); doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(140, 140, 140); doc.text(`Page ${i} of ${pages}`, pageW - margin, pageH - 6, {align:'right'}); doc.text('Adil Farm Manager', margin, pageH - 6); }
  return doc.output('blob');
}

async function khDoExport(fmt) {
  try {
    const scope = document.getElementById('khx-scope').value;
    const range = khExportRange();
    let t, extra = [];
    if(scope === 'statement') {
      const pid = document.getElementById('khx-party').value || khExportParty;
      if(!khParty(pid)) { toast('⚠️ Choose a party'); return; }
      t = khBuildStatement(pid, range);
    } else if(scope === 'summary') t = khBuildSummary();
    else {
      t = khBuildEntries(range);
      const s = khBuildSummary();
      extra = [{name:'Party balances', head:s.head, raw:s.raw}];
    }
    const stamp = todayStr();
    const safe = String(t.filename).replace(/[^\w\-]+/g, '_').replace(/_+/g, '_');
    let blob, name;
    if(fmt === 'pdf') { blob = khPdf(t); name = `${safe}-${stamp}.pdf`; }
    else if(fmt === 'xlsx') { blob = khXlsx(t, extra); name = `${safe}-${stamp}.xlsx`; }
    else { blob = new Blob([khCsv(t)], {type:'text/csv;charset=utf-8'}); name = `${safe}-${stamp}.csv`; }
    const ok = await saveFileToDevice(blob, name, `✅ Saved ${name}`);
    if(ok) closeGenericModal();
  } catch(e) { toast('⚠️ Export failed: ' + (e && e.message || e)); }
}

// ================================================================
// INTEGRATION: dashboard, alerts, cashflow
// ================================================================
function khAlertItems() {
  const out = [];
  (S.khataParties || []).forEach(p => {
    const d = khDue(p.id);
    if(d.overdueAmt > 0) out.push({type:'danger', text:`⏰ Overdue: ${esc(p.name)} ${d.side === 'give' ? '- you owe' : 'owes you'} ${fmtRs(d.overdueAmt)}`, sub: d.oldestOverdueDays ? `${d.oldestOverdueDays} days late` : 'Past due date', page:'khata', filter:'', _w: d.overdueAmt});
    const emi = khNextEmi(p);
    if(emi && emi.days <= 7) out.push({type:'', text:`💳 EMI due: ${esc(p.name)}`, sub:`${fmtRs(emi.amount)} ${emi.days === 0 ? 'today' : 'in ' + emi.days + ' day(s)'}`, page:'khata', filter:'', _w: 0});
    const t = p.terms;
    if(t && t.dueDate && Math.abs(khBalance(p.id)) > 0.5) {
      const left = Math.round((new Date(t.dueDate + 'T00:00:00') - new Date(todayStr() + 'T00:00:00')) / 86400000);
      if(left >= 0 && left <= 14) out.push({type:'', text:`📅 Loan due: ${esc(p.name)}`, sub:`Final date ${fmtDate(t.dueDate)} (${left} d) - ${fmtRs(Math.abs(khBalance(p.id)))} pending`, page:'khata', filter:'', _w: 0});
    }
  });
  return out.sort((a, b) => b._w - a._w).slice(0, 6);
}

function renderKhataDashCard() {
  const el = document.getElementById('dash-khata-card'); if(!el) return;
  const t = khTotals();
  if(!t.parties) { el.innerHTML = ''; return; }
  el.innerHTML = `<div class="kh-dash" onclick="showPage('khata')">
    <div style="font-size:12px;font-weight:800;color:var(--g7)">📒 Khata <span class="cpl-link">Open ›</span></div>
    <div class="kh-sum" style="margin-top:6px">
      <div class="kh-sum-card" style="background:var(--gp)"><div class="kh-sum-l">You'll get</div><div class="kh-sum-v" style="color:var(--gm)">${fmtRs(t.get)}</div></div>
      <div class="kh-sum-card" style="background:var(--rl)"><div class="kh-sum-l">You'll give</div><div class="kh-sum-v" style="color:var(--rd)">${fmtRs(t.give)}</div></div>
    </div>${t.overdue > 0 ? `<div class="kh-over" style="margin-top:6px">⏰ ${fmtRs(t.overdue)} overdue</div>` : ''}</div>`;
}

// money entries for the cash-flow page (credit goods are NOT cash until paid)
function khCashEntries() {
  const out = [];
  (S.khataEntries || []).forEach(e => {
    if(e.mode !== 'money') return;
    const p = khParty(e.partyId); if(!p) return;
    out.push({date:e.date, inflow: e.sign < 0 ? e.amount : 0, outflow: e.sign > 0 ? e.amount : 0, label: `${e.sign > 0 ? 'Paid / lent' : 'Received / borrowed'}: ${p.name}${e.note ? ' - ' + e.note : ''}`});
  });
  return out;
}

function khOutstandingHtml() {
  const t = khTotals(); if(!t.parties) return '';
  const rows = (S.khataParties || []).map(p => ({p, b: khBalance(p.id), d: khDue(p.id)})).filter(r => Math.abs(r.b) > 0.5);
  const sec = (title, color, list) => list.length ? `<div style="font-size:11px;font-weight:700;color:${color};text-transform:uppercase;letter-spacing:.5px;padding:8px 0 5px">${title}</div>` + list.map(r =>
    `<div class="card-sm" style="margin-bottom:6px;border-left:3px solid ${r.d.overdueAmt > 0 ? 'var(--rd)' : color};cursor:pointer" onclick="khOpenPartyPage('${r.p.id}')"><div style="display:flex;justify-content:space-between"><div><div style="font-size:13px;font-weight:600">${esc(r.p.name)}</div><div style="font-size:11px;color:var(--g4)">${esc(r.p.type || '')}${r.d.overdueAmt > 0 ? ' - overdue ' + fmtRs(r.d.overdueAmt) : (r.d.nextDue ? ' - due ' + fmtDate(r.d.nextDue.date) : '')}</div></div><div style="font-size:14px;font-weight:700;color:${color}">${fmtRs(Math.abs(r.b))}</div></div></div>`).join('') : '';
  return sec('📒 You will give', 'var(--rd)', rows.filter(r => r.b < 0).sort((a, b) => a.b - b.b)) + sec('📒 You will get', 'var(--gm)', rows.filter(r => r.b > 0).sort((a, b) => b.b - a.b));
}

// run migration now if app state is already loaded (khata.js can load after the state is ready)
try { khRunMigration(); } catch(e) { console.warn('Khata migration deferred', e); }
