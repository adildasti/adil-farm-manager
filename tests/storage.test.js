const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm'), fs = require('fs');
const crypto = require('node:crypto').webcrypto;
const { IDBFactory } = require('fake-indexeddb');
const { extractFunction } = require('./helpers.js');
const src = fs.readFileSync('' + require('path').join(__dirname, '..', 'app.js') + '', 'utf8');
const stmt = re => { const m = re.exec(src); return src.slice(m.index, src.indexOf(';', m.index) + 1); };

function makeEnv({ mirrorJson } = {}) {
  const store = new Map(); if (mirrorJson) store.set('afm2', mirrorJson);
  const localStorage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  const toasts = [];
  const ctx = vm.createContext({ console, Date, JSON, Math, Promise, Error, Object, Array, Number, String, Uint32Array, crypto, setTimeout, clearTimeout,
    indexedDB: new IDBFactory(), localStorage, window: {}, document: { getElementById: () => null, addEventListener() {}, visibilityState: 'visible' },
    toast: m => toasts.push(m), updateStorageStatusUI() {}, renderBackupSettings() {}, FARM_SETTINGS:{get:()=> 'PKR'}, _cycleMatchCache: new Map() });
  ctx.window.indexedDB = ctx.indexedDB;
  const code = [
    stmt(/const AFM_STORAGE_KEY = /), stmt(/const AFM_DB_NAME = /), stmt(/const AFM_DB_VERSION = /), stmt(/const AFM_STATE_STORE = /), stmt(/const AFM_ATTACHMENT_STORE = /), stmt(/const AFM_STATE_ID = /),
    stmt(/const AFM_ARRAY_KEYS = \[/), 'let _uidSeq = 0;', stmt(/let _afmDbPromise = null;/), stmt(/let _afmStorageReady = false;/), stmt(/let _afmStorageProblem = '';/),
    stmt(/const AFM_MIRROR_MAX_CHARS = /), 'let _afmWriteQueue = Promise.resolve(); let _afmSavePending = false; let _afmSaveTimer = null;',
    ...['afmDefaultSeason','defaultState','normalizeStateShape','uid','afmRefKey','afmCloneState','afmMigrateFieldSoilProfiles','afmRepairDuplicateIds','afmAddMigrationWarning','afmRepairReferencesToDuplicateIds',
      'afmEnsureFieldPlaceholder','afmEnsureCropPlaceholder','afmNormalizeRecordReferences','afmNormalizeReferences','afmNormalizePartnerFieldAssignments','afmCurrencyLabel','afmCurrencyFractionDigits','afmRoundMoney',
      'afmRepairLinkedCycleIds','afmRepairInventedFieldDefaults','afmIsMoneyActivity','afmClampPct','afmHasAmbiguousPartnerAssignmentForActivity','afmPartnerShareRows','afmNormalizePartnerShares',
      'afmFieldIdsFor','afmCropIdFor','afmSettlementPartnerId','afmAllocatedToActivity','afmSettlementItemsForPartner','afmPlanSettlementAllocations','afmMigrateSettlementAllocations',
      'afmPrepareFarmState','afmApplyIdentityMigration','afmSavePreIdentityMigrationCopy','afmSavePreCanonicalRepairCopy','readLegacyState','openAfmDb','afmDbGet','afmDbSet',
      'afmAttachmentKey','afmAttachmentDbGet','afmSeparateInlineAttachments','afmPruneStoredAttachments',
      '_afmStamp','initStateStorage','_afmWriteNow','saveIndexedDbBackedState','_afmFlushPendingSave','loadState'].map(n => extractFunction(src, n)),
    'save = saveIndexedDbBackedState;',
    'let S = loadState();',
    'globalThis.__get = () => ({ S, ready: _afmStorageReady, problem: _afmStorageProblem });',
    'globalThis.__setS = v => { S = v; };',
  ].join('\n');
  vm.runInContext(code, ctx);
  return { ctx, store, toasts };
}
const state = (n, at) => ({ fields: [{ id: 'f' }], activities: Array.from({ length: n }, (_, i) => ({ id: 'a' + i })), dataMeta: { lastSavedAt: at } });

test('normal run: IndexedDB is written and the localStorage mirror stays identical to it', async () => {
  const { ctx, store } = makeEnv();
  await ctx.initStateStorage();
  ctx.__setS(Object.assign(ctx.__get().S, state(3, '2026-11-20T10:00:00.000Z')));
  await ctx._afmWriteNow();
  const db = await ctx.afmDbGet('farm');
  assert.equal(db.activities.length, 3);
  assert.equal(JSON.parse(store.get('afm2')).activities.length, 3);
});

test('recovery: a mirror NEWER than the database is adopted, and the old database copy is kept aside', async () => {
  const mirror = state(5, '2026-11-20T12:00:00.000Z');
  const { ctx, store } = makeEnv({ mirrorJson: JSON.stringify(mirror) });
  await ctx.afmDbSet('farm', state(2, '2026-11-20T09:00:00.000Z'));         // older DB copy
  await ctx.initStateStorage();
  const { S, problem } = ctx.__get();
  assert.equal(S.activities.length, 5);
  assert.match(problem, /Recovered newer entries/);
  assert.equal((await ctx.afmDbGet('farm')).activities.length, 5);            // DB brought up to date
  assert.equal((await ctx.afmDbGet('recovery-before-mirror-adopt')).activities.length, 2);   // nothing destroyed
});

test('no data loss: an OLDER mirror never overwrites a newer database', async () => {
  const { ctx } = makeEnv({ mirrorJson: JSON.stringify(state(2, '2026-11-01T00:00:00.000Z')) });
  await ctx.afmDbSet('farm', state(9, '2026-11-20T09:00:00.000Z'));
  await ctx.initStateStorage();
  assert.equal(ctx.__get().S.activities.length, 9);
  assert.equal(ctx.__get().problem, '');
});

test('first run after upgrade: existing localStorage data migrates into IndexedDB', async () => {
  const { ctx } = makeEnv({ mirrorJson: JSON.stringify(state(4, '2026-10-01T00:00:00.000Z')) });
  await ctx.initStateStorage();
  assert.equal((await ctx.afmDbGet('farm')).activities.length, 4);
  assert.equal(ctx.__get().ready, true);
});

test('startup persists duplicate-ID repairs even when an older migration marker is present', async () => {
  const { ctx } = makeEnv();
  const broken = {
    fields:[{id:'same',name:'North'},{id:'same',name:'West'}],
    activities:[{id:'a1',fields:['West'],fieldIds:['same'],amount:100,unit:'money',paidBy:'owner'}],
    dataMeta:{lastSavedAt:'2026-11-20T10:00:00.000Z',migrations:{fieldCropIdsV1:true}}
  };
  await ctx.afmDbSet('farm', broken);
  await ctx.initStateStorage();
  const saved = await ctx.afmDbGet('farm');
  const backup = await ctx.afmDbGet('pre-canonical-repair-latest');
  const west = saved.fields.find(f => f.name === 'West');
  assert.notEqual(saved.fields[0].id,saved.fields[1].id);
  assert.equal(saved.activities[0].fieldIds[0],west.id);
  assert.equal(backup.state.fields[0].id,'same');
  assert.equal(ctx.__get().ready,true);
});

test('oversized state: the mirror is removed instead of being left stale', async () => {
  const { ctx, store } = makeEnv();
  await ctx.initStateStorage();
  const big = Object.assign(ctx.__get().S, state(1, '2026-11-20T10:00:00.000Z'));
  big.notes = [{ id: 'n', text: 'x'.repeat(3600000) }];
  ctx.__setS(big);
  await ctx._afmWriteNow();
  assert.equal(store.has('afm2'), false);
  assert.equal((await ctx.afmDbGet('farm')).fields.length, 1);                // DB still has everything
});

test('legacy receipt photos migrate to the attachment store without remaining in farm state or mirror', async () => {
  const proof = 'data:image/jpeg;base64,ZmFrZVJlY2VpcHQ=';
  const legacy = state(1, '2026-11-20T10:00:00.000Z');
  legacy.activities[0].attachments = [{ id: 'proof-1', name: 'receipt.jpg', dataUrl: proof }];
  const { ctx, store } = makeEnv({ mirrorJson: JSON.stringify(legacy) });
  await ctx.initStateStorage();
  const farm = await ctx.afmDbGet('farm');
  const ref = farm.activities[0].attachments[0];
  assert.ok(ref.storeKey);
  assert.equal(ref.dataUrl, undefined);
  assert.equal((await ctx.afmAttachmentDbGet(ref.storeKey)).dataUrl, proof);
  assert.equal(store.get('afm2').includes('ZmFrZVJlY2VpcHQ='), false);
  await ctx._afmWriteNow();
  assert.equal((await ctx.afmAttachmentDbGet(ref.storeKey)).dataUrl, proof);
});
