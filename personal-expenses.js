const PERSONAL_EXPENSE_CATEGORIES = ['Food','Household','Transport','Health','Education','Clothing','Entertainment','Other'];

function personalExpenseForBankTransaction(transactionId) {
  return (S.personalExpenses || []).find(expense => String(expense.bankTransactionId || '') === String(transactionId))
    || (S.personalExpenses || []).find(expense => String(expense.id || '') === String(bankTransaction(transactionId)?.linkId || ''))
    || null;
}

function personalExpenseNormalizeTags(value) {
  const seen = new Set();
  return String(value || '').split(',').map(tag => tag.trim()).filter(tag => {
    const key = tag.toLowerCase();
    if(!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 20);
}

function personalExpenseUpsertFromBank(transaction, details) {
  if(!Array.isArray(S.personalExpenses)) S.personalExpenses = [];
  const existing = personalExpenseForBankTransaction(transaction.id);
  const category = PERSONAL_EXPENSE_CATEGORIES.includes(details.category) ? details.category : 'Other';
  const expense = Object.assign(existing || {
    id:uid(),
    createdAt:new Date().toISOString(),
  }, {
    bankTransactionId:String(transaction.id),
    accountId:String(transaction.accountId),
    date:String(details.date || transaction.date || ''),
    amount:Math.round((Number(details.amount ?? transaction.amount) || 0) * 100) / 100,
    description:String(details.description || transaction.description || 'Personal expense').trim(),
    category,
    tags:Array.isArray(details.tags) ? personalExpenseNormalizeTags(details.tags.join(',')) : personalExpenseNormalizeTags(details.tags),
    updatedAt:new Date().toISOString(),
  });
  if(!existing) S.personalExpenses.push(expense);
  return expense;
}

function personalExpensesEnsureFromBank() {
  if(!Array.isArray(S.personalExpenses)) S.personalExpenses = [];
  let changed = false;
  (S.bankTransactions || []).filter(tx => tx.kind === 'personal').forEach(tx => {
    const record = personalExpenseForBankTransaction(tx.id);
    if(record) {
      if(tx.linkType !== 'personalExpense' || String(tx.linkId || '') !== String(record.id)) {
        tx.linkType = 'personalExpense'; tx.linkId = record.id; tx.linkMode = 'created'; changed = true;
      }
      return;
    }
    const expense = personalExpenseUpsertFromBank(tx, {date:tx.date, amount:tx.amount, description:tx.description, category:'Other', tags:[]});
    tx.linkType = 'personalExpense'; tx.linkId = expense.id; tx.linkMode = 'created'; changed = true;
  });
  return changed;
}

function personalExpenseVisibleRows() {
  const root = document.getElementById('personal-expenses-root');
  const query = String(root?.querySelector('#personal-expense-search')?.value || '').trim().toLowerCase();
  const category = root?.querySelector('#personal-expense-category')?.value || 'all';
  const from = root?.querySelector('#personal-expense-from')?.value || '';
  const to = root?.querySelector('#personal-expense-to')?.value || '';
  return (S.personalExpenses || []).filter(expense => {
    if(category !== 'all' && expense.category !== category) return false;
    if(from && String(expense.date || '') < from) return false;
    if(to && String(expense.date || '') > to) return false;
    if(query && !`${expense.description || ''} ${expense.category || ''} ${(expense.tags || []).join(' ')}`.toLowerCase().includes(query)) return false;
    return true;
  }).slice().sort((a,b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

function personalExpenseRow(expense) {
  return `<button type="button" class="personal-expense-row" onclick="bankOpenTransaction(${jsq(expense.bankTransactionId)})">
    <span><b>${esc(expense.description || 'Personal expense')}</b><small>${esc(fmtDate(expense.date))} · ${esc(expense.category || 'Other')}${expense.tags?.length ? ' · ' + esc(expense.tags.join(', ')) : ''}</small></span>
    <strong>${fmtRs(expense.amount)}</strong>
  </button>`;
}

function renderPersonalExpenses() {
  const root = document.getElementById('personal-expenses-root');
  if(!root) return;
  if(typeof AFM_CLOUD !== 'undefined' && !AFM_CLOUD.canViewPrivateFinance()) { root.innerHTML = ''; return; }
  if(personalExpensesEnsureFromBank()) save();
  const rows = personalExpenseVisibleRows();
  const total = rows.reduce((sum, expense) => sum + (Number(expense.amount) || 0), 0);
  const selectedCategory = root.querySelector('#personal-expense-category')?.value || 'all';
  const search = root.querySelector('#personal-expense-search')?.value || '';
  const from = root.querySelector('#personal-expense-from')?.value || '';
  const to = root.querySelector('#personal-expense-to')?.value || '';
  root.innerHTML = `
    <div class="ph"><div><div class="pt">Personal Expenses</div><div class="erp-subtitle">Private to your account in this shared farm; not included in farm costs or partner balances.</div></div></div>
    <div class="bank-summary"><div><small>Filtered total</small><b>${fmtRs(total)}</b></div><div><small>Entries</small><b>${rows.length}</b></div><div><small>All personal entries</small><b>${(S.personalExpenses || []).length}</b></div></div>
    <div class="personal-expense-controls">
      <input class="fi" id="personal-expense-search" value="${esc(search)}" placeholder="Search description or tags" oninput="renderPersonalExpenses()">
      <select class="fsel" id="personal-expense-category" onchange="renderPersonalExpenses()"><option value="all">All categories</option>${PERSONAL_EXPENSE_CATEGORIES.map(value => `<option ${selectedCategory === value ? 'selected' : ''}>${esc(value)}</option>`).join('')}</select>
      <label class="personal-expense-date">From <input class="fi" type="date" id="personal-expense-from" value="${esc(from)}" onchange="renderPersonalExpenses()"></label>
      <label class="personal-expense-date">To <input class="fi" type="date" id="personal-expense-to" value="${esc(to)}" onchange="renderPersonalExpenses()"></label>
    </div>
    <div class="bank-actions"><button class="btn-s" onclick="exportPersonalExpensesExcel()">Export Excel</button><button class="btn-s" onclick="exportPersonalExpensesPDF()">Export PDF</button><button class="btn-p" onclick="showPage('bank-statement')">＋ Record bank payment</button></div>
    <div class="personal-expense-list">${rows.length ? rows.map(personalExpenseRow).join('') : '<div class="bank-empty">No personal expenses match this view. Record a bank payment and choose Personal expense.</div>'}</div>`;
}

function exportPersonalExpensesExcel() {
  return (async () => {
    try {
      if(typeof window.afmLoadLib === 'function') await window.afmLoadLib('xlsx');
      if(typeof XLSX === 'undefined') throw new Error('Excel export library is unavailable.');
      const rows = personalExpenseVisibleRows().map(expense => ({
        Date:expense.date || '',
        Description:expense.description || '',
        Category:expense.category || 'Other',
        Tags:(expense.tags || []).join(', '),
        Amount:Number(expense.amount) || 0,
      }));
      if(!rows.length) { toast('No personal expenses to export'); return false; }
      const workbook = XLSX.utils.book_new();
      const sheet = XLSX.utils.json_to_sheet(rows);
      sheet['!cols'] = [{wch:14},{wch:34},{wch:18},{wch:28},{wch:16}];
      XLSX.utils.book_append_sheet(workbook, sheet, 'Personal Expenses');
      const bytes = XLSX.write(workbook, {bookType:'xlsx', type:'array'});
      const blob = new Blob([bytes], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
      return saveFileToDevice(blob, `afm-personal-expenses-${todayStr()}.xlsx`);
    } catch(error) {
      toast(`⚠️ Excel export failed: ${error.message}`);
      return false;
    }
  })();
}

function exportPersonalExpensesPDF() {
  return (async () => {
    try {
      if(typeof window.afmLoadLib === 'function') await window.afmLoadLib('pdf');
      if(typeof window.jspdf === 'undefined') throw new Error('PDF export library is unavailable.');
      const rows = personalExpenseVisibleRows();
      if(!rows.length) { toast('No personal expenses to export'); return false; }
      const {jsPDF} = window.jspdf;
      const doc = new jsPDF({orientation:'landscape', unit:'mm', format:'a4'});
      const pageWidth = 297, left = 12, right = 285;
      let y = 16;
      const drawHeader = () => {
        doc.setFillColor(26,58,26); doc.rect(0,0,pageWidth,18,'F');
        doc.setTextColor(255,255,255); doc.setFont('helvetica','bold'); doc.setFontSize(13);
        doc.text('Personal Expenses',left,11);
        doc.setFont('helvetica','normal'); doc.setFontSize(9);
        doc.text(`Exported ${todayStr()}`,right,11,{align:'right'});
        doc.setTextColor(30,30,30);
        y = 27;
      };
      drawHeader();
      doc.setFont('helvetica','bold'); doc.setFontSize(8);
      doc.text('Date',left,y); doc.text('Description',42,y); doc.text('Category',151,y); doc.text('Tags',190,y); doc.text('Amount',right,y,{align:'right'});
      y += 6; doc.setFont('helvetica','normal');
      rows.forEach(expense => {
        const descriptionLines = doc.splitTextToSize(String(expense.description || 'Personal expense'), 100);
        const tagLines = doc.splitTextToSize((expense.tags || []).join(', '), 82);
        const lines = Math.max(descriptionLines.length, tagLines.length, 1);
        const height = Math.max(6, lines * 4 + 2);
        if(y + height > 195) { doc.addPage(); drawHeader(); }
        doc.text(String(expense.date || ''),left,y);
        doc.text(descriptionLines,42,y);
        doc.text(String(expense.category || 'Other'),151,y);
        doc.text(tagLines,190,y);
        doc.text(fmtRs(expense.amount),right,y,{align:'right'});
        y += height;
      });
      doc.setFont('helvetica','bold');
      doc.text(`Total: ${fmtRs(rows.reduce((sum, expense) => sum + (Number(expense.amount) || 0), 0))}`,right,y + 4,{align:'right'});
      const blob = doc.output('blob');
      return saveFileToDevice(blob, `afm-personal-expenses-${todayStr()}.pdf`);
    } catch(error) {
      toast(`⚠️ PDF export failed: ${error.message}`);
      return false;
    }
  })();
}
