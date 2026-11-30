// Edit / delete of individual stock-history entries (inventory module).
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');

const FNS = ['cloneForAudit', 'recordAuditTrail', 'afmEnsureMoveIds', 'afmMoveOwner', 'afmMoveIsCosted', 'afmReweighCost',
  'afmSettleItemStatus', 'afmDeleteInventoryMove', 'afmUpdateInventoryMove'];

function env(inventory, extra = {}) {
  let n = 0;
  const S = Object.assign({ inventory, inputPurchases: [], activities: [], auditTrail: [] }, extra);
  const ctx = load('app.js', FNS, { globals: { S, uid: () => `new-${++n}` } });
  return { S, ctx };
}
const item = (over = {}) => ({ id: 'i1', name: 'Urea', category: 'Fertilizer', unit: 'bag', status: 'active', qty: 15, costPerUnit: 4000,
  moves: [
    { id: 'm1', date: '2026-10-01', type: 'purchase', qty: 10, unitCost: 3000, note: 'first' },
    { id: 'm2', date: '2026-10-05', type: 'purchase', qty: 10, unitCost: 5000, note: 'second' },
    { id: 'm3', date: '2026-10-10', type: 'adjust', qty: -5, note: 'spoiled' }
  ], ...over });

test('delete a manual adjustment gives the stock back', () => {
  const { S, ctx } = env([item()]);
  const r = ctx.afmDeleteInventoryMove('i1', 'm3');
  assert.equal(r.ok, true);
  assert.equal(S.inventory[0].qty, 20);
  assert.equal(S.inventory[0].moves.length, 2);
  assert.equal(S.auditTrail[0].action, 'delete');
});

test('delete a legacy purchase removes its qty and re-weighs the average cost', () => {
  const { S, ctx } = env([item()]);           // 20 bought, 5 lost -> 15 @ 4000 (value 60000)
  const r = ctx.afmDeleteInventoryMove('i1', 'm2');
  assert.equal(r.ok, true);
  assert.equal(S.inventory[0].qty, 5);
  // value 60000 - 10*5000 = 10000 over 5 bags
  assert.equal(S.inventory[0].costPerUnit, 2000);
});

test('refuses to delete a purchase whose stock was already used up', () => {
  const { S, ctx } = env([item({ qty: 3 })]);
  const r = ctx.afmDeleteInventoryMove('i1', 'm2');
  assert.equal(r.ok, false);
  assert.match(r.error, /stock adjustment/);
  assert.equal(S.inventory[0].qty, 3);
  assert.equal(S.inventory[0].moves.length, 3);
});

test('edit quantity, cost, date and note; stock follows the difference', () => {
  const { S, ctx } = env([item()]);
  const r = ctx.afmUpdateInventoryMove('i1', 'm1', { date: '2026-09-28', qty: 12, unitCost: 3500, note: 'fixed' });
  assert.equal(r.ok, true);
  const it = S.inventory[0];
  assert.equal(it.qty, 17);
  assert.equal(it.moves[0].qty, 12); assert.equal(it.moves[0].date, '2026-09-28'); assert.equal(it.moves[0].note, 'fixed');
  assert.ok(it.moves[0].editedAt);
  // value 15*4000 - 10*3000 + 12*3500 = 72000 over 17
  assert.equal(it.costPerUnit, Math.round(72000 / 17 * 1e6) / 1e6);
  assert.equal(S.auditTrail[0].action, 'update');
});

test('edit validates sign by entry type and refuses negative stock', () => {
  const { S, ctx } = env([item()]);
  assert.equal(ctx.afmUpdateInventoryMove('i1', 'm1', { qty: -3 }).ok, false);
  assert.equal(ctx.afmUpdateInventoryMove('i1', 'm1', { qty: 0 }).ok, false);
  assert.equal(ctx.afmUpdateInventoryMove('i1', 'm3', { qty: -40 }).ok, false);   // would need -25 stock
  assert.equal(S.inventory[0].qty, 15);
  assert.equal(ctx.afmUpdateInventoryMove('i1', 'm3', { qty: 4, note: 'found some' }).ok, true); // adjust may flip sign
  assert.equal(S.inventory[0].qty, 24);
});

test('stock reaching zero marks the item finished; restoring stock reactivates it', () => {
  const { S, ctx } = env([item({ qty: 5, moves: [{ id: 'a', date: '2026-10-01', type: 'adjust', qty: 5, note: '' }] })]);
  ctx.afmDeleteInventoryMove('i1', 'a');
  assert.equal(S.inventory[0].qty, 0); assert.equal(S.inventory[0].status, 'finished');
  S.inventory[0].moves.push({ id: 'b', date: '2026-10-02', type: 'adjust', qty: -2, note: '' });
  S.inventory[0].qty = 0; S.inventory[0].status = 'finished';
  ctx.afmDeleteInventoryMove('i1', 'b');
  assert.equal(S.inventory[0].qty, 2); assert.equal(S.inventory[0].status, 'active');
});

test('entries owned by an input purchase or a field activity are not editable here', () => {
  const { S, ctx } = env([item({ moves: [
    { id: 'p', date: '2026-10-01', type: 'purchase', qty: 10, unitCost: 3000, inputPurchaseId: 'ip1' },
    { id: 'u', date: '2026-10-02', type: 'use', qty: -2, activityId: 'act1' },
    { id: 'orphan', date: '2026-10-03', type: 'use', qty: -1, activityId: 'gone' }] })],
    { inputPurchases: [{ id: 'ip1' }], activities: [{ id: 'act1' }] });
  assert.equal(ctx.afmMoveOwner(S.inventory[0].moves[0]), 'purchase');
  assert.equal(ctx.afmMoveOwner(S.inventory[0].moves[1]), 'activity');
  assert.equal(ctx.afmMoveOwner(S.inventory[0].moves[2]), 'manual');
  assert.equal(ctx.afmDeleteInventoryMove('i1', 'p').ok, false);
  assert.equal(ctx.afmUpdateInventoryMove('i1', 'u', { qty: -1 }).ok, false);
  assert.equal(ctx.afmDeleteInventoryMove('i1', 'orphan').ok, true);   // activity already deleted: orphan can be cleaned up
  assert.equal(S.inventory[0].qty, 16);
});

test('old moves without an id get one so they can be addressed', () => {
  const { S, ctx } = env([item({ moves: [{ date: '2026-10-01', type: 'adjust', qty: 1 }] })]);
  ctx.afmEnsureMoveIds();
  assert.ok(S.inventory[0].moves[0].id);
});

test('one refresh updates every screen that shows stock or purchases', () => {
  const calls = [];
  const el = { classList: { contains: () => true } };
  const ctx = load('app.js', ['afmRefreshInventoryViews', 'afmHistoryReturnIfAny', 'afmOpenFromHistory'], {
    globals: {
      S: { inventory: [{ id: 'i1' }] },
      renderInventory: () => calls.push('inventory'), renderDashIfActive: () => calls.push('dash'),
      renderLedger: () => calls.push('ledger'), renderLedgerDerivedViewsIfActive: () => calls.push('derived'),
      MARKET_INTEL: { renderFullPage: id => calls.push('market:' + id) },
      document: { getElementById: () => el },
      openInventoryHistory: id => calls.push('history:' + id), editAct: id => calls.push('editAct:' + id),
      INPUT_PURCHASES: { editPurchase: id => calls.push('editPurchase:' + id) }
    }
  });
  ctx.afmRefreshInventoryViews();
  assert.deepEqual(calls, ['inventory', 'dash', 'market:market-page-body', 'ledger', 'derived']);

  calls.length = 0;
  ctx.afmOpenFromHistory('i1', 'act1', 'editAct');
  ctx.afmHistoryReturnIfAny('someOtherRecord');   // a different record finishing must not reopen history
  assert.deepEqual(calls, ['editAct:act1']);
  ctx.afmHistoryReturnIfAny('act1');               // the record opened from history finishing reopens it, once
  ctx.afmHistoryReturnIfAny('act1');
  assert.deepEqual(calls, ['editAct:act1', 'history:i1']);
});
