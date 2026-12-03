// Bank register. Bank movements are cash records; linked farm and Khata entries
// are references to the same payment, not duplicate bank movements.
function bankEnsure() {
  if(!Array.isArray(S.bankAccounts)) S.bankAccounts = [];
  if(!Array.isArray(S.bankTransactions)) S.bankTransactions = [];
  if(!Array.isArray(S.bankReconciliations)) S.bankReconciliations = [];
  if(!Array.isArray(S.khataParties)) S.khataParties = [];
  if(!Array.isArray(S.khataEntries)) S.khataEntries = [];
}

function bankMoney(value) {
  return typeof afmRoundMoney === 'function'
    ? afmRoundMoney(value)
    : Math.round((Number(value) || 0) * 100) / 100;
}

function bankAccount(id) {
  return (S.bankAccounts || []).find(account => String(account.id) === String(id)) || null;
}

function bankTransaction(id) {
  return (S.bankTransactions || []).find(tx => String(tx.id) === String(id)) || null;
}

function bankTransactionEffect(tx) {
  const amount = Math.abs(Number(tx.amount) || 0);
  if(tx.kind === 'opening') return tx.direction === 'out' ? -amount : amount;
  return ['income', 'transfer-in'].includes(tx.kind) ? amount : -amount;
}

function bankAccountBalance(accountId, uptoDate) {
  return bankMoney((S.bankTransactions || [])
    .filter(tx => String(tx.accountId) === String(accountId) && (!uptoDate || String(tx.date || '') <= uptoDate))
    .reduce((balance, tx) => balance + bankTransactionEffect(tx), 0));
}

function bankTotalBalance() {
  return bankMoney((S.bankAccounts || []).reduce((total, account) => total + bankAccountBalance(account.id), 0));
}

function bankRenderDashboardBalance() {
  const root = document.getElementById('dash-bank-balance');
  if(!root) return;
  const accounts = S.bankAccounts || [];
  root.innerHTML = accounts.length ? `<button type="button" class="bank-dashboard-card" onclick="showPage('bank-statement')">
    <span class="bank-dashboard-main"><span><small>Combined balance · ${accounts.length} account${accounts.length === 1 ? '' : 's'}</small><b>${fmtRs(bankTotalBalance())}</b></span><span class="bank-dashboard-link">View statements →</span></span>
    <span class="bank-dashboard-accounts">${accounts.map(account => `<span>${esc(account.name)} <b>${fmtRs(bankAccountBalance(account.id))}</b></span>`).join('')}</span>
  </button>` : `<button type="button" class="bank-dashboard-card bank-dashboard-empty" onclick="showPage('bank-statement')"><span><small>Bank balances</small><b>Add an account to see combined balance</b></span><span class="bank-dashboard-link">Set up →</span></button>`;
}

function bankAccountReconciledThrough(accountId) {
  return (S.bankReconciliations || []).filter(r => String(r.accountId) === String(accountId) && r.status === 'reconciled')
    .map(r => r.date).sort().pop() || '';
}

function bankInvalidateReconciliations(accountId, dates) {
  const changedDates = (Array.isArray(dates) ? dates : [dates]).filter(Boolean).map(String);
  if(!changedDates.length) return;
  const earliest = changedDates.sort()[0];
  const affected = (S.bankReconciliations || []).filter(r => String(r.accountId) === String(accountId)
    && r.status === 'reconciled' && String(r.date || '') >= earliest);
  affected.forEach(record => {
    record.calculatedBalance = bankAccountBalance(accountId, record.date);
    record.difference = bankMoney(record.statementBalance - record.calculatedBalance);
    record.status = 'needs-review';
    (S.bankTransactions || []).forEach(tx => {
      if(String(tx.accountId) === String(accountId) && String(tx.date || '') <= String(record.date || '')) tx.reconciled = false;
    });
  });
}

function bankRenderPage() {
  bankEnsure();
  const root = document.getElementById('bank-statement-root');
  if(!root) return;
  const selectedId = String(root.dataset.accountId || '');
  const accounts = S.bankAccounts || [];
  const selected = bankAccount(selectedId) || accounts[0] || null;
  if(selected && selected.id !== selectedId) root.dataset.accountId = selected.id;
  const cards = accounts.map(account => {
    const balance = bankAccountBalance(account.id);
    return `<button type="button" class="bank-account-card ${selected && String(selected.id) === String(account.id) ? 'active' : ''}" onclick="bankSelectAccount(${jsq(account.id)})">
      <span><b>${esc(account.name)}</b><small>${esc(account.bankName || 'Bank account')}${account.accountNumber ? ' · ' + esc(account.accountNumber) : ''}</small></span>
      <strong>${fmtRs(balance)}</strong></button>`;
  }).join('');
  const txs = selected ? (S.bankTransactions || []).filter(tx => String(tx.accountId) === String(selected.id))
    .slice().sort((a,b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.createdAt || '').localeCompare(String(a.createdAt || ''))) : [];
  let running = selected ? bankAccountBalance(selected.id) : 0;
  const rowBalances = new Map();
  txs.forEach(tx => {
    rowBalances.set(tx.id, running);
    running = bankMoney(running - bankTransactionEffect(tx));
  });
  const reconciledThrough = selected ? bankAccountReconciledThrough(selected.id) : '';
  const reconciliationRows = selected ? (S.bankReconciliations || []).filter(r => String(r.accountId) === String(selected.id))
    .slice().sort((a,b) => String(b.date || '').localeCompare(String(a.date || ''))) : [];
  root.innerHTML = `
    <div class="ph"><div><div class="pt">Bank Statement</div><div class="erp-subtitle">Running bank balance, payments, linked records, and reconciliation.</div></div></div>
    <div class="bank-actions"><button class="btn-s" onclick="bankOpenAccount()">＋ Add account</button>${selected ? `<button class="btn-s" onclick="bankOpenTransaction()">＋ Record transaction</button><button class="btn-s" onclick="bankOpenReconciliation()">Reconcile</button><button class="btn-s" onclick="bankOpenAccount(${jsq(selected.id)})">Edit account</button>` : ''}</div>
    ${accounts.length ? `<div class="bank-account-list">${cards}</div>` : `<div class="bank-empty">Add a bank account and enter its opening balance to start the statement.</div>`}
    ${selected ? `<div class="bank-summary">
      <div><small>Current balance</small><b>${fmtRs(bankAccountBalance(selected.id))}</b></div>
      <div><small>Reconciled through</small><b>${reconciledThrough ? fmtDate(reconciledThrough) : 'Not reconciled'}</b></div>
      <div><small>Transactions</small><b>${txs.length}</b></div>
    </div>
    <div class="bank-table-wrap"><table class="bank-table"><thead><tr><th>Date</th><th>Description</th><th>Category</th><th>Money out</th><th>Money in</th><th>Balance</th><th>Status</th></tr></thead><tbody>
      ${txs.length ? txs.map(tx => {
        const effect = bankTransactionEffect(tx);
        const link = bankLinkedLabel(tx);
        const status = tx.kind === 'opening' ? 'Opening balance'
          : tx.kind.startsWith('transfer-') ? 'Account transfer'
            : tx.reconciled ? 'Reconciled' : link ? 'Linked' : 'Unreconciled';
        return `<tr><td>${esc(fmtDate(tx.date))}</td><td><button class="bank-row-link" onclick="bankOpenTransaction(${jsq(tx.id)})">${esc(tx.description || bankKindLabel(tx))}</button></td>
          <td>${esc(bankCategoryLabel(tx))}${link ? `<small>${esc(link)}</small>` : ''}</td>
          <td class="bank-out">${effect < 0 ? fmtRs(-effect) : ''}</td><td class="bank-in">${effect > 0 ? fmtRs(effect) : ''}</td><td><b>${fmtRs(rowBalances.get(tx.id) || 0)}</b></td><td>${esc(status)}</td></tr>`;
      }).join('') : `<tr><td colspan="7" class="bank-empty">No transactions recorded for this account yet.</td></tr>`}
    </tbody></table></div>
    <div class="bank-mobile-list">${txs.map(tx => {
      const effect = bankTransactionEffect(tx), link = bankLinkedLabel(tx);
      return `<button class="bank-mobile-row" onclick="bankOpenTransaction(${jsq(tx.id)})"><span><b>${esc(tx.description || bankKindLabel(tx))}</b><small>${esc(fmtDate(tx.date))} · ${esc(bankCategoryLabel(tx))}${link ? ' · ' + esc(link) : ''}</small></span><span class="${effect < 0 ? 'bank-out' : 'bank-in'}">${effect < 0 ? '−' : '+'}${fmtRs(Math.abs(effect))}<small>Balance ${fmtRs(rowBalances.get(tx.id) || 0)}</small></span></button>`;
    }).join('') || '<div class="bank-empty">No transactions recorded for this account yet.</div>'}</div>
    ${reconciliationRows.length ? `<div class="bank-section-title">Reconciliation history</div>${reconciliationRows.map(r => `<div class="bank-reconciliation-row"><span><b>${esc(fmtDate(r.date))}</b><small>Statement ${fmtRs(r.statementBalance)} · Book ${fmtRs(r.calculatedBalance)}</small></span><b class="${r.status === 'reconciled' ? 'bank-in' : 'bank-out'}">${r.status === 'reconciled' ? 'Reconciled' : 'Difference ' + fmtRs(r.difference)}</b></div>`).join('')}` : ''}` : ''}`;
}

function bankKindLabel(tx) {
  return ({opening:'Opening balance',income:'Deposit',expense:'Payment',personal:'Personal expense','transfer-in':'Transfer in','transfer-out':'Transfer out'})[tx.kind] || 'Bank transaction';
}

function bankCategoryLabel(tx) {
  if(tx.kind === 'opening') return 'Opening balance';
  if(tx.kind === 'income') return tx.category === 'khata' ? 'Khata receipt' : tx.category === 'farm' ? 'Farm income' : 'Other deposit';
  if(tx.kind === 'expense') return tx.category === 'farm' ? 'Farm expense' : tx.category === 'khata' ? 'Khata payment' : 'Other payment';
  if(tx.kind === 'personal') return 'Personal expense · owner draw';
  return tx.kind.startsWith('transfer') ? 'Between own accounts' : '';
}

function bankLinkedLabel(tx) {
  if(tx.linkType === 'activity') {
    const activity = (S.activities || []).find(a => String(a.id) === String(tx.linkId));
    return activity ? `Farm ledger · ${activity.type}` : 'Farm ledger link missing';
  }
  if(tx.linkType === 'khata') {
    const entry = (S.khataEntries || []).find(e => String(e.id) === String(tx.linkId));
    const party = entry && (S.khataParties || []).find(p => String(p.id) === String(entry.partyId));
    return entry ? `Khata · ${party?.name || 'Party'}` : 'Khata link missing';
  }
  if(tx.transferId) return 'Own-account transfer';
  return '';
}

function bankSelectAccount(accountId) {
  const root = document.getElementById('bank-statement-root');
  if(root) root.dataset.accountId = String(accountId || '');
  bankRenderPage();
}

function bankOpenAccount(accountId) {
  bankEnsure();
  const account = accountId ? bankAccount(accountId) : null;
  const openingRows = account ? (S.bankTransactions || []).filter(tx => String(tx.accountId) === String(account.id) && tx.kind === 'opening') : [];
  const openingLocked = !!(account && ((S.bankReconciliations || []).some(r => String(r.accountId) === String(account.id))
    || openingRows.some(tx => tx.reconciled)));
  const opening = openingRows.reduce((total, tx) => total + bankTransactionEffect(tx), 0);
  const openingDate = openingRows[0]?.date || todayStr();
  document.getElementById('generic-modal-title').textContent = account ? 'Edit bank account' : 'Add bank account';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Account name</label><input class="fi" id="bank-account-name" value="${esc(account?.name || '')}" placeholder="e.g. Farm current account"></div>
    <div class="fg"><label class="fl">Bank name</label><input class="fi" id="bank-account-bank" value="${esc(account?.bankName || '')}" placeholder="Bank or institution"></div>
    <div class="fg"><label class="fl">Account number (optional; last digits are enough)</label><input class="fi" id="bank-account-number" value="${esc(account?.accountNumber || '')}" maxlength="32"></div>
    <div class="fg"><label class="fl">Opening balance</label><input class="fi" type="number" step="0.01" id="bank-account-opening" value="${account ? esc(opening) : '0'}" ${openingLocked ? 'disabled' : ''}></div>
    <div class="fg"><label class="fl">Opening balance date</label><input class="fi" type="date" id="bank-account-opening-date" value="${esc(openingDate)}" ${openingLocked ? 'disabled' : ''}></div>
    <div class="settlement-detail-muted">Enter a negative balance if the account is overdrawn. Opening balances are locked after the account has been reconciled.</div>
    <button class="btn-p" onclick="bankSaveAccount(${jsq(account?.id || '')})">Save account</button>
    ${account ? `<button class="btn-s" style="color:var(--rd)" onclick="bankDeleteAccount(${jsq(account.id)})">Delete empty account</button>` : ''}
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function bankSaveAccount(accountId) {
  bankEnsure();
  const name = document.getElementById('bank-account-name')?.value.trim() || '';
  if(!name) { toast('Enter an account name'); return; }
  const bankName = document.getElementById('bank-account-bank')?.value.trim() || '';
  const accountNumber = document.getElementById('bank-account-number')?.value.trim() || '';
  let account = accountId ? bankAccount(accountId) : null;
  if(account) {
    const openingRows = (S.bankTransactions || []).filter(tx => String(tx.accountId) === String(account.id) && tx.kind === 'opening');
    const opening = bankMoney(Number(document.getElementById('bank-account-opening')?.value) || 0);
    const openingDate = document.getElementById('bank-account-opening-date')?.value || todayStr();
    const openingTx = openingRows[0];
    const openingChanged = opening !== openingRows.reduce((sum, tx) => sum + bankTransactionEffect(tx), 0)
      || (!!openingTx && openingDate !== openingTx.date);
    if((S.bankReconciliations || []).some(r => String(r.accountId) === String(account.id)) && openingChanged) {
      toast('An opening balance cannot be changed after this account has been reconciled.'); return;
    }
    if(!openingDate) { toast('Enter the opening balance date.'); return; }
    const before = {...account};
    Object.assign(account, {name, bankName, accountNumber});
    if(typeof recordAuditTrail === 'function') recordAuditTrail('bankAccount', account.id, 'edit', before, account);
    if(openingTx) {
      const oldOpening = {...openingTx};
      openingTx.direction = opening < 0 ? 'out' : 'in';
      openingTx.amount = Math.abs(opening);
      openingTx.date = openingDate;
      if(typeof recordAuditTrail === 'function') recordAuditTrail('bankTransaction', openingTx.id, 'editOpeningBalance', oldOpening, openingTx);
    } else if(opening !== 0) {
      S.bankTransactions.push({id:uid(), accountId:account.id, kind:'opening', direction:opening < 0 ? 'out' : 'in',
        amount:Math.abs(opening), date:openingDate, description:'Opening balance', category:'opening', reconciled:false, createdAt:new Date().toISOString()});
    }
  } else {
    account = {id:uid(), name, bankName, accountNumber, createdAt:new Date().toISOString()};
    S.bankAccounts.push(account);
    const opening = bankMoney(Number(document.getElementById('bank-account-opening')?.value) || 0);
    if(opening !== 0) S.bankTransactions.push({id:uid(), accountId:account.id, kind:'opening',
      direction:opening < 0 ? 'out' : 'in', amount:Math.abs(opening),
      date:document.getElementById('bank-account-opening-date')?.value || todayStr(),
      description:'Opening balance', category:'opening', reconciled:false, createdAt:new Date().toISOString()});
    if(typeof recordAuditTrail === 'function') recordAuditTrail('bankAccount', account.id, 'create', null, account);
  }
  const root = document.getElementById('bank-statement-root');
  if(root) root.dataset.accountId = account.id;
  save(); closeGenericModal(); bankRenderPage(); bankRenderDashboardBalance();
}

function bankDeleteAccount(accountId) {
  const account = bankAccount(accountId);
  if(!account) return;
  const nonOpening = (S.bankTransactions || []).some(tx => String(tx.accountId) === String(accountId) && tx.kind !== 'opening');
  if(nonOpening || (S.bankReconciliations || []).some(r => String(r.accountId) === String(accountId))) {
    toast('This account has statement history and cannot be deleted. Keep it for audit history.');
    return;
  }
  if(!confirm(`Delete bank account "${account.name}" and its opening balance?`)) return;
  S.bankTransactions = (S.bankTransactions || []).filter(tx => String(tx.accountId) !== String(accountId));
  S.bankAccounts = S.bankAccounts.filter(a => String(a.id) !== String(accountId));
  if(typeof recordAuditTrail === 'function') recordAuditTrail('bankAccount', account.id, 'delete', account, null);
  save(); closeGenericModal(); bankRenderPage(); bankRenderDashboardBalance();
}

function bankOpenTransaction(transactionId) {
  bankEnsure();
  const tx = transactionId ? bankTransaction(transactionId) : null;
  if(tx && tx.kind === 'opening') {
    document.getElementById('generic-modal-title').textContent = 'Opening balance';
    document.getElementById('generic-modal-body').innerHTML = `<div class="settlement-detail-card"><div class="settlement-detail-heading">${esc(bankAccount(tx.accountId)?.name || 'Bank account')}</div><div class="settlement-detail-muted">${esc(fmtDate(tx.date))} · ${tx.direction === 'out' ? 'Opening overdraft' : 'Opening balance'} ${fmtRs(tx.amount)}</div></div><div class="settlement-detail-muted">For a wrong opening balance, delete this empty account and create it again. Opening entries remain protected in the statement history.</div><button class="btn-s" onclick="closeGenericModal()">Close</button>`;
    document.getElementById('generic-modal').classList.remove('hidden');
    return;
  }
  if(tx && tx.transferId) {
    document.getElementById('generic-modal-title').textContent = 'Own-account transfer';
    document.getElementById('generic-modal-body').innerHTML = `<div class="settlement-detail-card"><div class="settlement-detail-heading">${fmtRs(tx.amount)} · ${esc(fmtDate(tx.date))}</div><div class="settlement-detail-muted">${esc(tx.description || 'Transfer between your accounts')} · Paired transfer entries are kept together.</div></div><button class="btn-s" style="color:var(--rd)" onclick="bankDeleteTransaction(${jsq(tx.id)})">Delete both transfer entries</button><button class="btn-s" onclick="closeGenericModal()">Close</button>`;
    document.getElementById('generic-modal').classList.remove('hidden');
    return;
  }
  if(tx && tx.linkType) {
    const activity = tx.linkType === 'activity' && (S.activities || []).find(a => String(a.id) === String(tx.linkId));
    const khata = tx.linkType === 'khata' && (S.khataEntries || []).find(e => String(e.id) === String(tx.linkId));
    document.getElementById('generic-modal-title').textContent = 'Linked bank transaction';
    document.getElementById('generic-modal-body').innerHTML = `<div class="settlement-detail-card"><div class="settlement-detail-heading">${esc(tx.description || bankKindLabel(tx))} · ${fmtRs(tx.amount)}</div><div class="settlement-detail-muted">${esc(fmtDate(tx.date))} · ${esc(bankAccount(tx.accountId)?.name || 'Bank account')} · ${esc(bankCategoryLabel(tx))}</div></div>
      <div class="settlement-detail-muted">${esc(bankLinkedLabel(tx))}. Edit the linked record in its own ledger so the farm/Khata amounts stay consistent with this statement.</div>
      ${activity ? `<button class="btn-s" onclick="closeGenericModal();editAct(${jsq(activity.id)})">Open Farm Ledger entry</button>` : ''}
      ${khata ? `<button class="btn-s" onclick="closeGenericModal();khOpenPartyPage(${jsq(khata.partyId)})">Open Khata party</button>` : ''}
      ${tx.reconciled ? '<div class="settlement-detail-muted">This reconciliation is closed. Linked details cannot be detached.</div>' : `<button class="btn-s" onclick="bankUnlinkTransaction(${jsq(tx.id)})">Unlink record, keep bank movement</button>`}
      <button class="btn-s" onclick="closeGenericModal()">Close</button>`;
    document.getElementById('generic-modal').classList.remove('hidden');
    return;
  }
  if(tx) {
    document.getElementById('generic-modal-title').textContent = 'Bank transaction details';
    document.getElementById('generic-modal-body').innerHTML = `<div class="settlement-detail-card"><div class="settlement-detail-heading">${esc(tx.description || bankKindLabel(tx))}</div><div class="settlement-detail-muted">${esc(fmtDate(tx.date))} · ${esc(bankAccount(tx.accountId)?.name || 'Bank account')} · ${esc(bankCategoryLabel(tx))}</div><div style="font-weight:700;margin-top:8px">${bankTransactionEffect(tx) < 0 ? 'Money out' : 'Money in'} ${fmtRs(Math.abs(bankTransactionEffect(tx)))}</div></div>${tx.reconciled ? '<div class="settlement-detail-muted">This row is reconciled and cannot be changed.</div>' : `<button class="btn-s" onclick="bankOpenTransactionEdit(${jsq(tx.id)})">Edit transaction</button><button class="btn-s" style="color:var(--rd)" onclick="bankDeleteTransaction(${jsq(tx.id)})">Delete transaction</button>`}<button class="btn-s" onclick="closeGenericModal()">Close</button>`;
    document.getElementById('generic-modal').classList.remove('hidden');
    return;
  }
  bankOpenTransactionForm();
}

function bankOpenTransactionEdit(transactionId) {
  const tx = bankTransaction(transactionId);
  if(!tx || tx.linkType || tx.transferId || tx.kind === 'opening') return;
  if(tx.reconciled) { toast('A reconciled bank transaction cannot be edited.'); return; }
  bankOpenTransactionForm(tx);
}

function bankOpenTransactionForm(existing) {
  bankEnsure();
  if(!(S.bankAccounts || []).length) { toast('Add a bank account before recording transactions'); return; }
  const tx = existing || null;
  const root = document.getElementById('bank-statement-root');
  const currentAccount = String(root?.dataset.accountId || S.bankAccounts[0].id);
  const kind = tx?.kind || 'expense';
  const direction = ['income','transfer-in'].includes(kind) ? 'in' : 'out';
  const accounts = S.bankAccounts.map(a => `<option value="${esc(a.id)}" ${String(a.id) === String(tx?.accountId || currentAccount) ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
  const canEditKind = !tx;
  document.getElementById('generic-modal-title').textContent = tx ? 'Edit bank transaction' : 'Record bank transaction';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Bank account</label><select class="fsel" id="bank-tx-account">${accounts}</select></div>
    ${canEditKind ? `<div class="fg"><label class="fl">Transaction type</label><select class="fsel" id="bank-tx-kind" onchange="bankRefreshTransactionForm()"><option value="expense">Payment from bank</option><option value="income">Deposit to bank</option><option value="transfer">Transfer between my accounts</option></select></div>` : `<div class="settlement-detail-muted">${esc(bankKindLabel(tx))}</div>`}
    <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="bank-tx-date" value="${esc(tx?.date || todayStr())}"></div>
    <div class="fg"><label class="fl">Amount</label><input class="fi" type="number" min="0.01" step="0.01" id="bank-tx-amount" value="${tx ? esc(tx.amount) : ''}"></div>
    <div class="fg"><label class="fl">Description / reference</label><input class="fi" id="bank-tx-description" value="${esc(tx?.description || '')}" placeholder="Cheque no., transfer reference, payee"></div>
    <div id="bank-tx-classification"></div>
    <div id="bank-tx-error" class="settlement-detail-muted" style="color:var(--rd)"></div>
    <button class="btn-p" onclick="bankSaveTransaction(${jsq(tx?.id || '')})">Save transaction</button><button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  if(tx) bankRenderEditClassification(tx);
  else bankRefreshTransactionForm();
}

function bankRenderEditClassification(tx) {
  const box = document.getElementById('bank-tx-classification');
  if(!box) return;
  box.innerHTML = tx.kind === 'personal'
    ? '<div class="settlement-detail-muted">Personal spending is recorded as an owner draw and does not change farm profit or partner balances.</div>'
    : tx.kind === 'income'
      ? `<div class="fg"><label class="fl">Deposit category</label><select class="fsel" id="bank-tx-category"><option value="other" ${tx.category==='other'?'selected':''}>Other deposit</option></select></div>`
      : `<div class="fg"><label class="fl">Payment category</label><select class="fsel" id="bank-tx-category"><option value="other">Other payment</option></select></div>`;
}

function bankRefreshTransactionForm() {
  const kind = document.getElementById('bank-tx-kind')?.value || 'expense';
  const box = document.getElementById('bank-tx-classification');
  if(!box) return;
  if(kind === 'transfer') {
    box.innerHTML = `<div class="fg"><label class="fl">Transfer to</label><select class="fsel" id="bank-tx-destination"><option value="">Choose account</option>${(S.bankAccounts || []).map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></div>
      <div class="settlement-detail-muted">This creates matching outgoing and incoming statement rows. The transfer does not affect farm profit.</div>`;
    return;
  }
  if(kind === 'expense') {
    box.innerHTML = `<div class="fg"><label class="fl">Payment type</label><select class="fsel" id="bank-tx-category" onchange="bankRefreshTransactionLink()"><option value="farm">Farm expense</option><option value="khata">Khata payment</option><option value="personal">Personal expense</option></select></div><div id="bank-tx-link-fields"></div>`;
    bankRefreshTransactionLink();
  } else {
    box.innerHTML = `<div class="fg"><label class="fl">Deposit type</label><select class="fsel" id="bank-tx-category" onchange="bankRefreshTransactionLink()"><option value="farm">Farm income / sale</option><option value="khata">Khata receipt</option><option value="other">Other deposit</option></select></div><div id="bank-tx-link-fields"></div>`;
    bankRefreshTransactionLink();
  }
}

function bankRefreshTransactionLink() {
  const kind = document.getElementById('bank-tx-kind')?.value || 'expense';
  const category = document.getElementById('bank-tx-category')?.value || '';
  const box = document.getElementById('bank-tx-link-fields');
  if(!box) return;
  if(category === 'personal') {
    box.innerHTML = '<div class="settlement-detail-muted">Personal spending from farm bank is recorded as an owner draw, separate from farm costs and partner balances.</div>';
    return;
  }
  if(category === 'other') { box.innerHTML = ''; return; }
  const targetKind = category === 'farm' ? 'activity' : 'khata';
  const direction = kind === 'income' ? 'in' : 'out';
  const existing = targetKind === 'activity' ? bankEligibleActivities(kind) : bankEligibleKhataEntries(direction);
  const selector = existing.length ? `<div class="fg"><label class="fl">Link to an existing ${targetKind === 'activity' ? 'farm ledger transaction' : 'Khata entry'} (optional)</label><select class="fsel" id="bank-tx-existing"><option value="">Create a new linked entry</option>${existing.map(row => `<option value="${esc(row.id)}">${esc(row.label)}</option>`).join('')}</select></div>` : '';
  if(targetKind === 'khata') {
    const parties = (S.khataParties || []).filter(p => !p.archived);
    box.innerHTML = `${selector}<div class="fg" id="bank-tx-khata-party-wrap"><label class="fl">${direction === 'out' ? 'Pay Khata party' : 'Receive from Khata party'}</label><select class="fsel" id="bank-tx-khata-party"><option value="">Choose party</option>${parties.map(p => `<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.type || 'Party')}</option>`).join('')}</select></div>`;
    const select = document.getElementById('bank-tx-existing');
    if(select) select.onchange = () => { const field = document.getElementById('bank-tx-khata-party-wrap'); if(field) field.style.display = select.value ? 'none' : ''; };
    return;
  }
  const cycles = S.cycles || [];
  const typeOptions = (kind === 'income' ? ['Sale'] : ['Expense','Seed','Fertilizer','Spray','Irrigation','Labor (Shared)'])
    .map(type => `<option>${esc(type)}</option>`).join('');
  box.innerHTML = `${selector}<div id="bank-tx-new-farm" ${existing.length ? 'style="display:block"' : ''}>
    <div class="fg"><label class="fl">${kind === 'income' ? 'Farm income type' : 'Farm expense type'}</label><select class="fsel" id="bank-tx-farm-type">${typeOptions}</select></div>
    <div class="fg"><label class="fl">Crop cycle (optional)</label><select class="fsel" id="bank-tx-cycle"><option value="">No crop cycle</option>${cycles.map(c => `<option value="${esc(c.id)}">${esc(c.crop)} · ${esc((c.fields || []).join(', '))}</option>`).join('')}</select></div>
    ${kind === 'income' ? '<div class="fg"><label class="fl">Buyer (optional)</label><input class="fi" id="bank-tx-buyer" placeholder="Buyer name"></div>' : ''}
  </div>`;
  const select = document.getElementById('bank-tx-existing');
  if(select) select.onchange = () => { const fields = document.getElementById('bank-tx-new-farm'); if(fields) fields.style.display = select.value ? 'none' : ''; };
}

function bankEligibleActivities(kind) {
  const expectedType = kind === 'income' ? 'Sale' : '';
  return (S.activities || []).filter(activity => afmIsMoneyActivity(activity)
    && (expectedType ? activity.type === expectedType : activity.type !== 'Sale')
    && activity.paidBy !== 'partner'
    && !(activity.payerContributions || []).some(row => row.type === 'partner' && Number(row.amount) > 0)
    && !activity.bankTransactionId)
    .map(activity => ({id:activity.id, label:`${fmtDate(activity.date)} · ${activity.type} · ${activity.crop || (activity.fields || []).join(', ') || 'Farm'} · ${fmtRs(activity.amount)}`, amount:Number(activity.amount)||0}));
}

function bankEligibleKhataEntries(direction) {
  return (S.khataEntries || []).filter(entry => (entry.mode || 'money') === 'money'
    && (direction === 'in' ? Number(entry.sign) < 0 : Number(entry.sign) > 0)
    && !entry.bankTransactionId)
    .map(entry => {
      const party = (S.khataParties || []).find(p => String(p.id) === String(entry.partyId));
      return {id:entry.id, amount:Number(entry.amount)||0, label:`${fmtDate(entry.date)} · ${party?.name || 'Party'} · ${fmtRs(entry.amount)} · ${entry.note || 'Khata entry'}`};
    });
}

function bankSaveTransaction(transactionId) {
  bankEnsure();
  const amount = bankMoney(Number(document.getElementById('bank-tx-amount')?.value) || 0);
  const date = document.getElementById('bank-tx-date')?.value || '';
  const description = document.getElementById('bank-tx-description')?.value.trim() || '';
  const error = document.getElementById('bank-tx-error');
  const fail = message => { if(error) error.textContent = message; else toast(message); };
  if(!(amount > 0) || !date) return fail('Enter a valid amount and date.');
  const kind = document.getElementById('bank-tx-kind')?.value || (transactionId ? bankTransaction(transactionId)?.kind : 'expense');
  const accountId = document.getElementById('bank-tx-account')?.value || '';
  if(!bankAccount(accountId)) return fail('Choose a bank account.');
  if(kind === 'transfer') {
    const destinationId = document.getElementById('bank-tx-destination')?.value || '';
    if(!bankAccount(destinationId) || String(destinationId) === String(accountId)) return fail('Choose a different destination account.');
    const transferId = uid(), now = new Date().toISOString();
    const from = bankTransactionBase({accountId, date, amount, description:description || 'Transfer between own accounts'});
    const to = bankTransactionBase({accountId:destinationId, date, amount, description:description || `Transfer from ${bankAccount(accountId).name}`});
    S.bankTransactions.push({...from, id:uid(), kind:'transfer-out', category:'transfer', transferId, destinationAccountId:destinationId, createdAt:now},
      {...to, id:uid(), kind:'transfer-in', category:'transfer', transferId, sourceAccountId:accountId, createdAt:now});
    bankInvalidateReconciliations(accountId, date);
    bankInvalidateReconciliations(destinationId, date);
    if(typeof recordAuditTrail === 'function') recordAuditTrail('bankTransfer', transferId, 'create', null, {from:accountId,to:destinationId,amount,date});
    save(); closeGenericModal(); bankSelectAccount(accountId); return;
  }
  const tx = transactionId ? bankTransaction(transactionId) : null;
  if(transactionId && !tx) return fail('Bank transaction not found.');
  if(tx && tx.reconciled) return fail('A reconciled bank transaction cannot be edited.');
  const category = document.getElementById('bank-tx-category')?.value || (tx && tx.category) || '';
  const direction = kind === 'income' ? 'in' : 'out';
  let linkType = '', linkId = '', linkMode = '', type = kind;
  if(kind === 'expense') {
    if(!['farm','khata','personal','other'].includes(category)) return fail('Choose a payment category.');
    type = category === 'personal' ? 'personal' : 'expense';
  } else if(kind === 'income') {
    if(!['farm','khata','other'].includes(category)) return fail('Choose a deposit category.');
    type = 'income';
  } else if(!tx) return fail('Unsupported bank transaction type.');
  const existingId = document.getElementById('bank-tx-existing')?.value || '';
  if(category === 'farm' && existingId) {
    const linked = bankEligibleActivities(kind).find(row => String(row.id) === String(existingId));
    if(!linked) return fail('That farm ledger entry is already linked or no longer available.');
    if(Math.abs(linked.amount - amount) > 0.005) return fail(`Enter the exact ledger amount (${fmtRs(linked.amount)}) to link this transaction.`);
    linkType = 'activity'; linkId = existingId; linkMode = 'existing';
  } else if(category === 'khata') {
    const partyId = document.getElementById('bank-tx-khata-party')?.value || '';
    if(existingId) {
      const linked = bankEligibleKhataEntries(direction).find(row => String(row.id) === String(existingId));
      if(!linked) return fail('That Khata entry is already linked or no longer available.');
      if(Math.abs(linked.amount - amount) > 0.005) return fail(`Enter the exact Khata amount (${fmtRs(linked.amount)}) to link this transaction.`);
      linkType = 'khata'; linkId = existingId; linkMode = 'existing';
    } else {
      if(!partyId || !(S.khataParties || []).some(p => String(p.id) === String(partyId))) return fail('Choose a Khata party.');
      linkType = 'khata'; linkMode = 'created';
    }
  } else if(category === 'farm') {
    linkType = 'activity'; linkMode = 'created';
  }

  const before = tx ? JSON.parse(JSON.stringify(tx)) : null;
  const next = Object.assign(tx || bankTransactionBase({}), {
    id:tx ? tx.id : uid(), accountId, date, amount, description:description || (type === 'personal' ? 'Personal expense' : type === 'income' ? 'Deposit' : 'Bank payment'),
    kind:type, category, linkType, linkId, linkMode,
    reconciled:!!(tx && tx.reconciled), updatedAt:new Date().toISOString(),
  });
  if(tx) Object.assign(tx, next);
  else { next.createdAt = new Date().toISOString(); S.bankTransactions.push(next); }
  if(linkMode === 'created' && linkType === 'activity') {
    const cycleId = document.getElementById('bank-tx-cycle')?.value || '';
    const cycle = (S.cycles || []).find(c => String(c.id) === String(cycleId));
    const activityType = document.getElementById('bank-tx-farm-type')?.value || (kind === 'income' ? 'Sale' : 'Expense');
    const activity = {
      id:uid(), type:activityType, fields:cycle ? (cycle.fields || []).slice() : [],
      fieldIds:cycle ? afmFieldIdsFor(cycle) : [], crop:cycle?.crop || '', cycleId:cycle?.id || '',
      amount, unit:'money', isMoney:true, date,
      note:[document.getElementById('bank-tx-buyer')?.value.trim(), description].filter(Boolean).join(' · ') || (type === 'income' ? 'Bank deposit' : 'Bank-paid farm expense'),
      ownerPct:cycle ? arrangementOwnerPct(cycle.id) : 50, partnerPct:cycle ? 100 - arrangementOwnerPct(cycle.id) : 50,
      paidBy:'owner', laborPartnerOnly:false, laborOwnerOnly:false,
      ...(kind === 'income' ? {payerContributionsSnapshotV1:true,payerContributions:[{type:'owner',amount}]} : {}),
      source:'bankStatement', sourceId:next.id, bankTransactionId:next.id,
    };
    if(kind === 'income') activity.buyer = document.getElementById('bank-tx-buyer')?.value.trim() || '';
    S.activities.unshift(activity);
    next.linkId = activity.id;
    if(typeof syncCycleFromActivity === 'function') syncCycleFromActivity(activity);
    if(typeof recordAuditTrail === 'function') recordAuditTrail('activities', activity.id, 'createFromBank', null, activity);
  } else if(linkMode === 'created' && linkType === 'khata') {
    const partyId = document.getElementById('bank-tx-khata-party')?.value || '';
    const entry = {id:uid(), partyId, date, sign:direction === 'out' ? 1 : -1, mode:'money', amount,
      note:description || (direction === 'out' ? 'Paid from bank' : 'Received in bank'),
      ref:next.id, method:'Bank transfer', dueDate:'', attachments:[], bankTransactionId:next.id,
      createdAt:new Date().toISOString(), updatedAt:new Date().toISOString()};
    S.khataEntries.push(entry); next.linkId = entry.id;
    if(typeof recordAuditTrail === 'function') recordAuditTrail('khataEntry', entry.id, 'createFromBank', null, entry);
  } else if(linkMode === 'existing' && linkType === 'activity') {
    const activity = (S.activities || []).find(a => String(a.id) === String(linkId));
    if(activity) { activity.bankTransactionId = next.id; activity.bankAccountId = accountId; }
  } else if(linkMode === 'existing' && linkType === 'khata') {
    const entry = (S.khataEntries || []).find(e => String(e.id) === String(linkId));
    if(entry) {
      next.priorKhataMethod = entry.method || '';
      entry.method = 'Bank transfer';
      entry.bankTransactionId = next.id;
      entry.bankAccountId = accountId;
    }
  }
  if(before) bankInvalidateReconciliations(before.accountId, before.date);
  bankInvalidateReconciliations(accountId, date);
  if(typeof recordAuditTrail === 'function') recordAuditTrail('bankTransaction', next.id, tx ? 'edit' : 'create', before, next);
  save(); closeGenericModal(); bankSelectAccount(accountId);
  bankRenderDashboardBalance();
  if(typeof renderLedger === 'function') renderLedger();
  if(typeof renderDashIfActive === 'function') renderDashIfActive();
  if(typeof khRender === 'function' && document.getElementById('page-khata')?.classList.contains('active')) khRender();
}

function bankTransactionBase(values) {
  return {accountId:values.accountId || '', date:values.date || todayStr(), amount:Math.abs(Number(values.amount) || 0),
    description:values.description || '', category:'', linkType:'', linkId:'', linkMode:'', reconciled:false};
}

function bankSyncLinkedActivity(activity) {
  if(!activity?.bankTransactionId) return true;
  const tx = bankTransaction(activity.bankTransactionId);
  if(!tx || tx.linkType !== 'activity' || String(tx.linkId) !== String(activity.id)) return false;
  const isIncome = tx.kind === 'income';
  if(!afmIsMoneyActivity(activity) || (isIncome ? activity.type !== 'Sale' : activity.type === 'Sale')) return false;
  if(activity.paidBy === 'partner' || (activity.payerContributions || []).some(row => row.type === 'partner' && Number(row.amount) > 0)) return false;
  const amount = bankMoney(Number(activity.amount) || 0);
  if(!(amount > 0)) return false;
  const date = activity.date || tx.date;
  const changed = amount !== bankMoney(tx.amount) || String(date) !== String(tx.date || '');
  if(tx.reconciled && (amount !== bankMoney(tx.amount) || String(activity.date || '') !== String(tx.date || ''))) return false;
  if(!changed) return true;
  const oldDate = tx.date;
  tx.amount = amount;
  tx.date = date;
  bankInvalidateReconciliations(tx.accountId, [oldDate, tx.date]);
  return true;
}

function bankDetachLinkedActivity(activityId) {
  const activity = (S.activities || []).find(a => String(a.id) === String(activityId));
  if(!activity?.bankTransactionId) return;
  const tx = bankTransaction(activity.bankTransactionId);
  if(tx && tx.linkType === 'activity' && String(tx.linkId) === String(activity.id)) {
    tx.category = 'other';
    tx.linkType = '';
    tx.linkId = '';
    tx.linkMode = '';
  }
  delete activity.bankTransactionId;
  delete activity.bankAccountId;
}

function bankSyncLinkedKhataEntry(entry) {
  if(!entry?.bankTransactionId) return true;
  const tx = bankTransaction(entry.bankTransactionId);
  if(!tx || tx.linkType !== 'khata' || String(tx.linkId) !== String(entry.id)
    || (entry.mode || 'money') !== 'money'
    || entry.method !== 'Bank transfer'
    || (tx.kind === 'income' ? Number(entry.sign) >= 0 : Number(entry.sign) <= 0)) return false;
  const amount = bankMoney(Number(entry.amount) || 0);
  if(!(amount > 0)) return false;
  const date = entry.date || tx.date;
  const changed = amount !== bankMoney(tx.amount) || String(date) !== String(tx.date || '');
  if(tx.reconciled && (amount !== bankMoney(tx.amount) || String(entry.date || '') !== String(tx.date || ''))) return false;
  if(!changed) return true;
  const oldDate = tx.date;
  tx.amount = amount;
  tx.date = date;
  bankInvalidateReconciliations(tx.accountId, [oldDate, tx.date]);
  return true;
}

function bankDetachLinkedKhataEntry(entryId) {
  const entry = (S.khataEntries || []).find(e => String(e.id) === String(entryId));
  if(!entry?.bankTransactionId) return;
  const tx = bankTransaction(entry.bankTransactionId);
  if(tx && tx.linkType === 'khata' && String(tx.linkId) === String(entry.id)) {
    tx.category = 'other';
    tx.linkType = '';
    tx.linkId = '';
    tx.linkMode = '';
    delete tx.priorKhataMethod;
  }
  delete entry.bankTransactionId;
  delete entry.bankAccountId;
}

function bankUnlinkTransaction(transactionId) {
  const tx = bankTransaction(transactionId);
  if(!tx || !tx.linkType || tx.reconciled) { toast('This bank transaction cannot be unlinked.'); return; }
  const before = JSON.parse(JSON.stringify(tx));
  if(tx.linkType === 'activity') {
    const activity = (S.activities || []).find(a => String(a.id) === String(tx.linkId));
    if(activity && String(activity.bankTransactionId || '') === String(tx.id)) {
      delete activity.bankTransactionId;
      delete activity.bankAccountId;
    }
  } else if(tx.linkType === 'khata') {
    const entry = (S.khataEntries || []).find(e => String(e.id) === String(tx.linkId));
    if(entry && String(entry.bankTransactionId || '') === String(tx.id)) {
      entry.method = tx.priorKhataMethod || '';
      delete entry.bankTransactionId;
      delete entry.bankAccountId;
    }
    delete tx.priorKhataMethod;
  }
  tx.category = 'other';
  tx.linkType = '';
  tx.linkId = '';
  tx.linkMode = '';
  tx.updatedAt = new Date().toISOString();
  if(typeof recordAuditTrail === 'function') recordAuditTrail('bankTransaction', tx.id, 'unlink', before, tx);
  save(); closeGenericModal(); bankRenderPage(); bankRenderDashboardBalance();
}

function bankOpenReconciliation() {
  bankEnsure();
  const accountId = String(document.getElementById('bank-statement-root')?.dataset.accountId || S.bankAccounts[0]?.id || '');
  const account = bankAccount(accountId);
  if(!account) { toast('Choose a bank account first'); return; }
  document.getElementById('generic-modal-title').textContent = `Reconcile · ${account.name}`;
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Statement closing date</label><input class="fi" type="date" id="bank-recon-date" value="${esc(todayStr())}" onchange="bankUpdateReconciliationPreview(${jsq(account.id)})"></div>
    <div class="fg"><label class="fl">Closing balance shown by bank</label><input class="fi" type="number" step="0.01" id="bank-recon-balance" oninput="bankUpdateReconciliationPreview(${jsq(account.id)})"></div>
    <div id="bank-recon-preview" class="settlement-detail-muted"></div>
    <button class="btn-p" onclick="bankSaveReconciliation(${jsq(account.id)})">Save reconciliation</button><button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  bankUpdateReconciliationPreview(account.id);
}

function bankUpdateReconciliationPreview(accountId) {
  const date = document.getElementById('bank-recon-date')?.value || todayStr();
  const actual = bankAccountBalance(accountId, date);
  const enteredRaw = document.getElementById('bank-recon-balance')?.value;
  const entered = enteredRaw === undefined || enteredRaw === '' ? null : bankMoney(Number(enteredRaw));
  const difference = entered === null ? null : bankMoney(entered - actual);
  const box = document.getElementById('bank-recon-preview');
  if(box) box.textContent = `Book balance on ${fmtDate(date)}: ${fmtRs(actual)}${difference === null ? '' : ` · Difference: ${fmtRs(difference)}${difference === 0 ? ' · matches' : ' · investigate unreconciled entries'}`}`;
}

function bankSaveReconciliation(accountId) {
  const date = document.getElementById('bank-recon-date')?.value || '';
  const enteredValue = document.getElementById('bank-recon-balance')?.value;
  if(!date || enteredValue === '' || enteredValue === undefined || !Number.isFinite(Number(enteredValue))) {
    toast('Enter a statement date and closing balance'); return;
  }
  const statementBalance = bankMoney(Number(enteredValue));
  const calculatedBalance = bankAccountBalance(accountId, date);
  const difference = bankMoney(statementBalance - calculatedBalance);
  const record = {id:uid(), accountId:String(accountId), date, statementBalance, calculatedBalance, difference,
    status:Math.abs(difference) < 0.005 ? 'reconciled' : 'needs-review', createdAt:new Date().toISOString()};
  S.bankReconciliations.unshift(record);
  if(record.status === 'reconciled') {
    (S.bankTransactions || []).forEach(tx => {
      if(String(tx.accountId) === String(accountId) && String(tx.date || '') <= date) tx.reconciled = true;
    });
  }
  if(typeof recordAuditTrail === 'function') recordAuditTrail('bankReconciliation', record.id, 'create', null, record);
  save(); closeGenericModal(); bankRenderPage(); bankRenderDashboardBalance();
  toast(record.status === 'reconciled' ? 'Bank statement reconciled' : `Difference ${fmtRs(difference)} · review the statement rows before reconciling`);
}

function bankDeleteTransaction(transactionId) {
  const tx = bankTransaction(transactionId);
  if(!tx || tx.kind === 'opening') { toast('Opening balances cannot be deleted'); return; }
  const targets = tx.transferId ? (S.bankTransactions || []).filter(row => row.transferId === tx.transferId) : [tx];
  if(targets.some(row => row.reconciled)) { toast('A reconciled bank transaction cannot be deleted.'); return; }
  if(!confirm(`Delete ${targets.length > 1 ? 'both transfer entries' : 'this bank transaction'}?${tx.linkMode === 'created' ? '\n\nIts linked record created by this transaction will also be deleted.' : ''}`)) return;
  targets.forEach(row => {
    if(row.linkType === 'activity') {
      const activity = (S.activities || []).find(a => String(a.id) === String(row.linkId));
      if(activity && row.linkMode === 'created' && activity.source === 'bankStatement' && String(activity.sourceId) === String(row.id)) {
        S.activities = S.activities.filter(a => String(a.id) !== String(activity.id));
      } else if(activity && String(activity.bankTransactionId || '') === String(row.id)) {
        delete activity.bankTransactionId; delete activity.bankAccountId;
      }
    } else if(row.linkType === 'khata') {
      const entry = (S.khataEntries || []).find(e => String(e.id) === String(row.linkId));
      if(entry && row.linkMode === 'created' && String(entry.bankTransactionId || '') === String(row.id)) {
        S.khataEntries = S.khataEntries.filter(e => String(e.id) !== String(entry.id));
      } else if(entry && String(entry.bankTransactionId || '') === String(row.id)) {
        entry.method = row.priorKhataMethod || '';
        delete entry.bankTransactionId; delete entry.bankAccountId;
      }
    }
    if(typeof recordAuditTrail === 'function') recordAuditTrail('bankTransaction', row.id, 'delete', row, null);
  });
  const removedIds = new Set(targets.map(row => String(row.id)));
  S.bankTransactions = (S.bankTransactions || []).filter(row => !removedIds.has(String(row.id)));
  targets.forEach(row => bankInvalidateReconciliations(row.accountId, row.date));
  if(tx.transferId && typeof recordAuditTrail === 'function') recordAuditTrail('bankTransfer', tx.transferId, 'delete', {transactionIds:[...removedIds]}, null);
  if(typeof refreshCycleHarvestState === 'function') refreshCycleHarvestState();
  save(); closeGenericModal(); bankRenderPage();
  bankRenderDashboardBalance();
  if(typeof renderLedger === 'function') renderLedger();
  if(typeof renderDashIfActive === 'function') renderDashIfActive();
}

if(typeof document !== 'undefined') bankRenderDashboardBalance();
