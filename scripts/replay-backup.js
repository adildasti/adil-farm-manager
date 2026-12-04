#!/usr/bin/env node
// Replays a real backup against the shipped bank-screen code, entirely in memory (the file is never modified).
// Usage: node scripts/replay-backup.js path/to/afm-backup.json
// 1) checks bank <-> record link integrity, 2) lists unlinked "Bank transfer" Khata payments and links each one
// to the first account in a dry run, 3) re-checks integrity and confirms no record was created or lost.
const fs = require('fs');
const path = require('path');
const { load } = require('../tests/helpers');

const file = process.argv[2];
if(!file) { console.error('usage: node scripts/replay-backup.js <backup.json>'); process.exit(2); }
const S = JSON.parse(fs.readFileSync(file, 'utf8'));
['bankAccounts','bankTransactions','bankReconciliations','khataEntries','khataParties','settlements','activities','partners','inputPurchases']
  .forEach(k => { if(!Array.isArray(S[k])) S[k] = []; });

function integrity(label) {
  const problems = [];
  const lists = {khata:S.khataEntries, settlement:S.settlements, activity:S.activities, inputPurchase:S.inputPurchases};
  S.bankTransactions.filter(t => t.linkType).forEach(tx => {
    const rec = (lists[tx.linkType] || []).find(r => String(r.id) === String(tx.linkId));
    if(!rec) problems.push(`bank row ${tx.id} links to a missing ${tx.linkType} ${tx.linkId}`);
    else if(String(rec.bankTransactionId || '') !== String(tx.id)) problems.push(`${tx.linkType} ${rec.id} does not point back to bank row ${tx.id}`);
  });
  Object.entries(lists).forEach(([type, list]) => list.filter(r => r.bankTransactionId).forEach(r => {
    const tx = S.bankTransactions.find(t => String(t.id) === String(r.bankTransactionId));
    if(!tx) problems.push(`${type} ${r.id} points to a missing bank row ${r.bankTransactionId}`);
  }));
  const seen = new Map();
  S.bankTransactions.filter(t => t.kind !== 'opening' && !t.transferId).forEach(t => {
    const key = `${t.accountId}|${t.date}|${t.amount}|${t.kind}`;
    seen.set(key, (seen.get(key) || 0) + 1);
  });
  [...seen].filter(([, n]) => n > 1).forEach(([key]) => problems.push(`possible duplicate bank rows: ${key}`));
  console.log(`${label}: ${S.bankTransactions.length} bank rows, ${problems.length} problem(s)`);
  problems.forEach(p => console.log('  -', p));
  return problems;
}

integrity('before');
const bankBuiltSales = S.activities.filter(a => a.type === 'Sale' && a.source === 'bankStatement');
console.log(`Sales created by the old bank-screen builder: ${bankBuiltSales.length}`);
bankBuiltSales.forEach(a => console.log(`  - ${a.date} Rs ${a.amount} cycle=${a.cycleId || 'NONE'} owner/partner=${a.ownerPct}/${a.partnerPct} (check the share and the cycle)`));
const nodes = {'bank-tx-description':{value:''}, 'bank-tx-error':{textContent:''}, 'bank-tx-kind':{value:'expense'}, 'bank-tx-category':{value:'khata'}, 'bank-tx-new-link':{style:{}}, 'bank-tx-dup-hint':{textContent:''}, 'page-khata':{classList:{contains:()=>false}}};
let n = 0;
const names = ['bankEnsure','bankMoney','bankAccount','bankTransaction','bankTransactionBase','bankSaveTransaction','bankInvalidateReconciliations','bankRenderDashboardBalance','bankEligibleActivities','bankEligibleKhataEntries','bankEligibleSettlements','bankExistingRows','bankOpeningDate','bankBeforeOpeningError','bankDayDiff','bankDuplicateCandidates'];
const ctx = load('bank-statement.js', names, {statements:[/const BANK_PAYABLE_ACTIVITY_TYPES/], globals:{
  S, document:{getElementById:id => nodes[id] || null, querySelectorAll:() => []}, uid:() => `replay${++n}`, todayStr:() => new Date().toISOString().slice(0,10),
  esc:v => String(v), afmIsMoneyActivity:a => a.unit === 'money', fmtRs:v => `Rs ${v}`, fmtDate:v => v,
  save(){}, closeGenericModal(){}, bankSelectAccount(){}, bankRenderPage(){}, renderLedger(){}, renderDashIfActive(){}, renderSettlementPage(){},
  recordAuditTrail(){}, toast(){}, confirm:() => true,
}});

const candidates = ctx.bankEligibleKhataEntries('expense').filter(r => (S.khataEntries.find(e => e.id === r.id) || {}).method === 'Bank transfer');
console.log(`\nKhata payments marked "Bank transfer" with no bank row: ${candidates.length}`);
candidates.forEach(r => console.log('  -', r.label));
const account = S.bankAccounts[0];
if(!account) { console.log('No bank account to link to; stopping.'); process.exit(0); }
const khataBefore = S.khataEntries.length, bankBefore = S.bankTransactions.length;
candidates.forEach(r => {
  nodes['bank-tx-account'] = {value:account.id}; nodes['bank-tx-amount'] = {value:String(r.amount)};
  nodes['bank-tx-date'] = {value:r.date}; nodes['bank-tx-existing'] = {value:r.id}; nodes['bank-tx-error'].textContent = '';
  ctx.bankSaveTransaction('');
  if(nodes['bank-tx-error'].textContent) console.log(`  ! could not link ${r.id}: ${nodes['bank-tx-error'].textContent}`);
});
console.log(`\nAfter dry-run linking: Khata entries ${khataBefore} -> ${S.khataEntries.length} (must be equal), bank rows ${bankBefore} -> ${S.bankTransactions.length}`);
const problems = integrity('after');
process.exit(S.khataEntries.length === khataBefore && !problems.length ? 0 : 1);
