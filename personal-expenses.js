const PERSONAL_EXPENSE_CATEGORIES = ['Food','Household','Transport','Health','Education','Clothing','Entertainment','Other'];

function personalExpenseNormalizeCategoryName(value) {
  return String(value || '').trim().replace(/\s+/g, ' ');
}

function personalExpenseCategoryList() {
  const raw = Array.isArray(S.personalExpenseCategories) ? S.personalExpenseCategories : [];
  const seen = new Set();
  const categories = raw.map(personalExpenseNormalizeCategoryName).filter(category => {
    const key = category.toLowerCase();
    if(!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return categories.length ? categories : PERSONAL_EXPENSE_CATEGORIES.slice();
}

function personalExpenseEnsureCategories() {
  const categories = personalExpenseCategoryList();
  if(JSON.stringify(S.personalExpenseCategories || []) === JSON.stringify(categories)) return false;
  S.personalExpenseCategories = categories;
  return true;
}

function personalExpenseDefaultCategory() {
  const categories = personalExpenseCategoryList();
  return categories.find(category => category.toLowerCase() === 'other') || categories[0];
}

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
  personalExpenseEnsureCategories();
  if(!Array.isArray(S.personalExpenses)) S.personalExpenses = [];
  const existing = personalExpenseForBankTransaction(transaction.id);
  const categories = personalExpenseCategoryList();
  const category = categories.includes(details.category) ? details.category : personalExpenseDefaultCategory();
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

function personalExpenseOpenCategoryManager() {
  if(personalExpenseEnsureCategories()) save();
  const categories = personalExpenseCategoryList();
  document.getElementById('generic-modal-title').textContent = 'Manage expense categories';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="personal-expense-category-add">
      <input class="fi" id="personal-expense-new-category" maxlength="40" placeholder="New category name" aria-label="New category name">
      <button class="btn-p" onclick="personalExpenseAddCategory()">Add category</button>
    </div>
    <div class="personal-expense-category-list">${categories.map((category,index) => `<div class="personal-expense-category-row">
      <input class="fi" id="personal-expense-category-edit-${index}" maxlength="40" value="${esc(category)}" aria-label="Category name">
      <button class="btn-s" onclick="personalExpenseRenameCategory(${index})">Save</button>
      <button class="btn-s personal-expense-category-remove" onclick="personalExpenseDeleteCategory(${index})">Remove</button>
    </div>`).join('')}</div>
    <div class="settlement-detail-muted">Renaming updates existing expenses. Removing a category moves its expenses to Other when available, otherwise to the first remaining category.</div>
    <button class="btn-s" onclick="closeGenericModal()">Done</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function personalExpenseAddCategory() {
  const input = document.getElementById('personal-expense-new-category');
  const name = personalExpenseNormalizeCategoryName(input?.value);
  if(!name) { toast('Enter a category name.'); return false; }
  if(name.length > 40) { toast('Category names can be up to 40 characters.'); return false; }
  const categories = personalExpenseCategoryList();
  if(categories.some(category => category.toLowerCase() === name.toLowerCase())) {
    toast('That category already exists.');
    return false;
  }
  S.personalExpenseCategories = [...categories, name];
  save();
  personalExpenseOpenCategoryManager();
  toast(`Added ${name}.`);
  return true;
}

function personalExpenseRenameCategory(index) {
  const categories = personalExpenseCategoryList();
  const oldName = categories[index];
  if(!oldName) return false;
  const input = document.getElementById(`personal-expense-category-edit-${index}`);
  const newName = personalExpenseNormalizeCategoryName(input?.value);
  if(!newName) { toast('Enter a category name.'); return false; }
  if(newName.length > 40) { toast('Category names can be up to 40 characters.'); return false; }
  if(categories.some((category, i) => i !== index && category.toLowerCase() === newName.toLowerCase())) {
    toast('That category already exists.');
    return false;
  }
  if(newName !== oldName) {
    S.personalExpenseCategories = categories.map((category, i) => i === index ? newName : category);
    (S.personalExpenses || []).forEach(expense => {
      if(expense.category === oldName) {
        expense.category = newName;
        expense.updatedAt = new Date().toISOString();
      }
    });
    save();
  }
  personalExpenseOpenCategoryManager();
  if(newName !== oldName) toast(`Renamed ${oldName} to ${newName}.`);
  return true;
}

function personalExpenseDeleteCategory(index) {
  const categories = personalExpenseCategoryList();
  const category = categories[index];
  if(!category) return false;
  if(categories.length <= 1) { toast('Keep at least one expense category.'); return false; }
  const remaining = categories.filter((_, i) => i !== index);
  const destination = remaining.find(item => item.toLowerCase() === 'other') || remaining[0];
  const affected = (S.personalExpenses || []).filter(expense => expense.category === category);
  if(!confirm(`Remove "${category}"? ${affected.length ? `${affected.length} existing expense${affected.length === 1 ? '' : 's'} will move to "${destination}".` : ''}`)) return false;
  S.personalExpenseCategories = remaining;
  affected.forEach(expense => {
    expense.category = destination;
    expense.updatedAt = new Date().toISOString();
  });
  save();
  personalExpenseOpenCategoryManager();
  renderPersonalExpenses();
  toast(`Removed ${category}${affected.length ? `; moved expenses to ${destination}` : ''}.`);
  return true;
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
  const categoriesChanged = personalExpenseEnsureCategories();
  const expensesChanged = personalExpensesEnsureFromBank();
  if(categoriesChanged || expensesChanged) save();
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
      <select class="fsel" id="personal-expense-category" onchange="renderPersonalExpenses()"><option value="all">All categories</option>${personalExpenseCategoryList().map(value => `<option ${selectedCategory === value ? 'selected' : ''}>${esc(value)}</option>`).join('')}</select>
      <label class="personal-expense-date">From <input class="fi" type="date" id="personal-expense-from" value="${esc(from)}" onchange="renderPersonalExpenses()"></label>
      <label class="personal-expense-date">To <input class="fi" type="date" id="personal-expense-to" value="${esc(to)}" onchange="renderPersonalExpenses()"></label>
    </div>
    <div class="bank-actions"><button class="btn-s" onclick="personalExpenseOpenCategoryManager()">Manage categories</button><button class="btn-s" onclick="exportPersonalExpensesExcel()">Export Excel</button><button class="btn-s" onclick="exportPersonalExpensesPDF()">Export PDF</button><button class="btn-p" onclick="showPage('bank-statement')">＋ Record bank payment</button></div>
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
