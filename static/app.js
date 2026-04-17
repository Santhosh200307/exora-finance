/* ═══════════════════════════════════════════════════════════════
   Exora Finance Tracker — Frontend App (app.js)
   Talks to the Flask REST API for all data.
   ═══════════════════════════════════════════════════════════════ */

'use strict';

// ─── State ────────────────────────────────────────────────────────────────────

let currentPage   = 'dashboard';
let currentType   = 'in';    // for Add Transaction form
let ledgerFilter  = 'all';
let ledgerSearch  = '';
let allTx         = [];       // cached ledger rows
let toastTimer    = null;
let deleteTargetId = null;

// ─── Init ─────────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  updateSideDate();
  setInterval(updateSideDate, 60_000);

  // Default date = today
  const today = new Date().toISOString().split('T')[0];
  document.getElementById('fDate').value = today;
  document.getElementById('fNext').value = today;

  loadDashboard();
  loadCompanies();
});

function updateSideDate() {
  const d = new Date();
  document.getElementById('sideDate').textContent =
    d.toLocaleDateString('en-IN', { weekday:'short', day:'numeric', month:'short', year:'numeric' });
}

// ─── Navigation ───────────────────────────────────────────────────────────────

function navigate(page, btn) {
  // Deactivate all pages & nav items
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));

  document.getElementById('page-' + page).classList.add('active');
  btn.classList.add('active');

  const titles = {
    dashboard: 'Dashboard',
    add:       'Add Transaction',
    ledger:    'Ledger',
    autopay:   'Auto Payments',
    budgets:   'Budgets',
    settings:  'Settings'
  };
  document.getElementById('pageTitle').textContent = titles[page] || page;

  // Show search bar only on ledger
  document.getElementById('globalSearchWrap').style.display =
    page === 'ledger' ? 'flex' : 'none';

  currentPage = page;

  if (page === 'dashboard') loadDashboard();
  if (page === 'ledger')    renderLedger();
  if (page === 'autopay')   loadAutopay();
  if (page === 'budgets')   loadBudgets();
}

function refresh() {
  if (currentPage === 'dashboard') loadDashboard();
  if (currentPage === 'ledger')    renderLedger();
  if (currentPage === 'autopay')   loadAutopay();
  toast('Refreshed', 'info');
}

// ─── Logout ───────────────────────────────────────────────────────────────────

async function doLogout() {
  await apiFetch('/api/logout', { method: 'POST' });
  window.location.href = '/';
}

// ─── API helper ───────────────────────────────────────────────────────────────

async function apiFetch(url, opts = {}) {
  try {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts
    });
    if (res.status === 401) { window.location.href = '/'; return null; }
    return res.json();
  } catch (e) {
    toast('Network error — is the server running?', 'error');
    return null;
  }
}

// ─── Dashboard ────────────────────────────────────────────────────────────────

async function loadDashboard() {
  const data = await apiFetch('/api/stats');
  if (!data) return;

  const fmt = n => '₹' + Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2 });

  document.getElementById('kBalance').textContent = fmt(data.net_balance);
  document.getElementById('kTxTotal').textContent = data.total_count + ' transactions';
  document.getElementById('kInflow').textContent  = fmt(data.inflow.amount);
  document.getElementById('kInCount').textContent = data.inflow.count + ' entries';
  document.getElementById('kOutflow').textContent = fmt(data.outflow.amount);
  document.getElementById('kOutCount').textContent = data.outflow.count + ' entries';
  document.getElementById('kAuto').textContent    = fmt(data.auto.amount);
  document.getElementById('kAutoCount').textContent = data.auto.count + ' recurring';

  renderRecentList(data.recent);
  renderCategoryBreakdown(data.categories);
  loadTrendChart();
}

function renderRecentList(items) {
  const el = document.getElementById('recentList');
  if (!items || items.length === 0) {
    el.innerHTML = '<div class="empty"><div class="empty-icon">🗒</div>No transactions yet. <br>Add your first one!</div>';
    return;
  }
  const icons = { in: '↑', out: '↓', auto: '↻' };
  el.innerHTML = items.map(tx => `
    <div class="recent-item">
      <div class="recent-icon ${tx.type}">${icons[tx.type]}</div>
      <div class="recent-info">
        <div class="recent-co">${esc(tx.company)}</div>
        <div class="recent-cat">${esc(tx.category || '—')}</div>
      </div>
      <div class="recent-right">
        <div class="recent-amt ${tx.type}">${tx.type === 'in' ? '+' : '-'}₹${fmtNum(tx.amount)}</div>
        <div class="recent-date">${fmtDate(tx.tx_date)}</div>
      </div>
    </div>
  `).join('');
}

function renderCategoryBreakdown(cats) {
  const el = document.getElementById('catBreakdown');
  if (!cats || cats.length === 0) {
    el.innerHTML = '<div class="empty"><div class="empty-icon">📊</div>No categories yet.</div>';
    return;
  }

  // Group by category, sum amounts
  const grouped = {};
  cats.forEach(c => {
    if (!grouped[c.category]) grouped[c.category] = 0;
    grouped[c.category] += c.total;
  });

  const entries = Object.entries(grouped).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const max = Math.max(...entries.map(e => e[1]));

  const colors = ['#aa44ff','#34d399','#f87171','#60a5fa','#f59e0b','#ec4899','#8b5cf6','#06b6d4'];

  el.innerHTML = entries.map(([name, amt], i) => `
    <div class="cat-row">
      <div class="cat-top">
        <div class="cat-name">${esc(name)}</div>
        <div class="cat-amt">₹${fmtNum(amt)}</div>
      </div>
      <div class="cat-bar-track">
        <div class="cat-bar-fill" style="width:${(amt/max*100).toFixed(1)}%;background:${colors[i%colors.length]}"></div>
      </div>
    </div>
  `).join('');
}

// ─── Ledger ───────────────────────────────────────────────────────────────────

async function renderLedger() {
  document.getElementById('ledgerRows').innerHTML = '<div class="loading pad">Loading...</div>';

  const params = new URLSearchParams({ type: ledgerFilter, limit: 500 });
  const cat = document.getElementById('filterCat').value;
  const dFrom = document.getElementById('filterDateFrom').value;
  const dTo = document.getElementById('filterDateTo').value;
  
  if (cat) params.set('category', cat);
  if (ledgerSearch) params.set('search', ledgerSearch);
  if (dFrom) params.set('date_from', dFrom);
  if (dTo) params.set('date_to', dTo);

  const data = await apiFetch('/api/transactions?' + params.toString());
  if (!data) return;

  allTx = data.transactions;

  // Populate category filter dropdown
  const catSelect = document.getElementById('filterCat');
  const catVal = catSelect.value;
  // Re-populate only if needed
  if (catSelect.options.length === 1) {
    const catsData = await apiFetch('/api/categories');
    if (catsData) {
      catsData.forEach(c => {
        const opt = document.createElement('option');
        opt.value = c; opt.textContent = c;
        catSelect.appendChild(opt);
      });
      catSelect.value = catVal;
    }
  }

  if (allTx.length === 0) {
    document.getElementById('ledgerRows').innerHTML =
      '<div class="empty"><div class="empty-icon">📋</div>No transactions found.</div>';
    return;
  }

  const icons = { in: '↑', out: '↓', auto: '↻' };
  document.getElementById('ledgerRows').innerHTML = allTx.map(tx => `
    <div class="table-row" id="row-${tx.id}">
      <div class="td"><div class="icon-sm ${tx.type}">${icons[tx.type]}</div></div>
      <div class="td bold">${esc(tx.company)}<br><span style="font-size:11px;color:var(--text-muted);font-weight:400">${esc(tx.reason || '')}</span></div>
      <div class="td muted">${esc(tx.category || '—')}</div>
      <div class="td muted">${fmtDate(tx.tx_date)}</div>
      <div class="td right bold amt-${tx.type}">${tx.type === 'in' ? '+' : '-'}₹${fmtNum(tx.amount)}</div>
      <div class="td right"><span class="type-badge ${tx.type}">${tx.type === 'in' ? 'Money In' : tx.type === 'out' ? 'Money Out' : 'Auto Pay'}</span></div>
      <div class="td row-actions">
        <button class="act-btn" onclick="confirmDelete(${tx.id})" title="Delete">✕</button>
      </div>
    </div>
  `).join('');
}

function setFilter(type, btn) {
  ledgerFilter = type;
  document.querySelectorAll('.ftab').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  renderLedger();
}

function searchChanged() {
  ledgerSearch = document.getElementById('globalSearch').value.trim();
  renderLedger();
}

// ─── Auto Pay ─────────────────────────────────────────────────────────────────

async function loadAutopay() {
  document.getElementById('autopayRows').innerHTML = '<div class="loading pad">Loading...</div>';

  const data = await apiFetch('/api/transactions?type=auto&limit=200');
  if (!data) return;

  const rows = data.transactions;
  if (rows.length === 0) {
    document.getElementById('autopayRows').innerHTML =
      '<div class="empty"><div class="empty-icon">↻</div>No recurring payments set up yet.</div>';
    document.getElementById('autoSummary').innerHTML = '';
    return;
  }

  const today = new Date().toISOString().split('T')[0];

  document.getElementById('autopayRows').innerHTML = rows.map(tx => {
    let chipClass = 'future', chipLabel = 'Upcoming';
    if (tx.next_due) {
      if (tx.next_due < today) { chipClass = 'overdue'; chipLabel = 'OVERDUE'; }
      else if (tx.next_due === today) { chipClass = 'today'; chipLabel = 'Today'; }
    }
    return `
      <div class="table-row auto-row-cols">
        <div class="td bold">${esc(tx.company)}<br><span style="font-size:11px;color:var(--text-muted);font-weight:400">${esc(tx.reason || '')}</span></div>
        <div class="td muted">${esc(tx.category || '—')}</div>
        <div class="td muted">${esc(tx.frequency || 'Monthly')}</div>
        <div class="td">
          ${tx.next_due ? fmtDate(tx.next_due) : '—'}
          ${tx.next_due ? `<br><span class="due-chip ${chipClass}">${chipLabel}</span>` : ''}
        </div>
        <div class="td right bold amt-auto">₹${fmtNum(tx.amount)}</div>
        <div class="td row-actions">
          <button class="act-btn" onclick="confirmDelete(${tx.id})" title="Delete">✕</button>
        </div>
      </div>
    `;
  }).join('');

  const total = rows.reduce((s, r) => s + r.amount, 0);
  const overdue = rows.filter(r => r.next_due && r.next_due < today).length;
  document.getElementById('autoSummary').innerHTML =
    `<strong>${rows.length}</strong> recurring payment${rows.length > 1 ? 's' : ''} &nbsp;|&nbsp;
     Total per cycle: <strong>₹${fmtNum(total)}</strong>
     ${overdue ? ` &nbsp;|&nbsp; <span style="color:var(--red)">${overdue} overdue</span>` : ''}`;
}

async function processAutopayNow() {
  const btn = document.getElementById('processBtn');
  btn.disabled = true;
  btn.textContent = '↻ Processing...';

  const data = await apiFetch('/api/autopay/process', { method: 'POST' });
  btn.disabled = false;
  btn.textContent = '↻ Process Now';

  if (!data) return;
  if (data.count === 0) {
    toast('No payments due today', 'info');
  } else {
    toast(`${data.count} payment${data.count > 1 ? 's' : ''} processed`, 'success');
    loadAutopay();
    if (currentPage === 'dashboard') loadDashboard();
  }
}

// ─── Add Transaction Form ─────────────────────────────────────────────────────

function setType(type) {
  currentType = type;
  ['in','out','auto'].forEach(t => {
    const btn = document.getElementById('tab' + t.charAt(0).toUpperCase() + t.slice(1));
    btn.classList.remove('active', 'tin', 'tout', 'tauto');
  });
  const activeBtn = document.getElementById('tab' + type.charAt(0).toUpperCase() + type.slice(1));
  activeBtn.classList.add('active', 't' + type);
  document.getElementById('recurFields').style.display = type === 'auto' ? 'block' : 'none';
}

function clearForm() {
  document.getElementById('fCo').value = '';
  document.getElementById('fAmt').value = '';
  document.getElementById('fCat').value = '';
  document.getElementById('fDate').value = new Date().toISOString().split('T')[0];
  document.getElementById('fReason').value = '';
  document.getElementById('fFreq').value = 'Monthly';
  document.getElementById('fNext').value = new Date().toISOString().split('T')[0];
  setType('in');
}

async function submitTransaction() {
  const company = document.getElementById('fCo').value.trim();
  const amount  = parseFloat(document.getElementById('fAmt').value);
  const category= document.getElementById('fCat').value;
  const date    = document.getElementById('fDate').value;
  const reason  = document.getElementById('fReason').value.trim();
  const freq    = document.getElementById('fFreq').value;
  const nextDue = document.getElementById('fNext').value;

  if (!company) { toast('Company / Entity is required', 'error'); return; }
  if (!amount || amount <= 0) { toast('Enter a valid amount', 'error'); return; }

  const btn = document.getElementById('btn-submit');
  const label = document.getElementById('submitLabel');
  btn.disabled = true;
  label.textContent = 'Saving...';

  const payload = {
    type:     currentType,
    company:  company,
    amount:   amount,
    category: category,
    date:     date || new Date().toISOString().split('T')[0],
    reason:   reason,
    frequency: freq,
    next_due:  nextDue
  };

  const data = await apiFetch('/api/transactions', {
    method: 'POST',
    body: JSON.stringify(payload)
  });

  btn.disabled = false;
  label.textContent = 'Add Transaction';

  if (data && data.success) {
    toast('Transaction added successfully', 'success');
    clearForm();
    await loadCompanies();
    // Refresh category dropdown on next ledger visit
    const catSelect = document.getElementById('filterCat');
    // Remove cached options so they reload
    while (catSelect.options.length > 1) catSelect.remove(1);
  } else if (data) {
    toast((data.errors || [data.message || 'Failed to add transaction']).join(', '), 'error');
  }
}

// ─── Company autocomplete ─────────────────────────────────────────────────────

async function loadCompanies() {
  const data = await apiFetch('/api/companies');
  if (!data) return;
  const dl = document.getElementById('coList');
  dl.innerHTML = '';
  data.forEach(c => {
    const opt = document.createElement('option');
    opt.value = c;
    dl.appendChild(opt);
  });
}

// ─── Delete ───────────────────────────────────────────────────────────────────

function confirmDelete(id) {
  deleteTargetId = id;
  document.getElementById('modalOverlay').style.display = 'flex';
  document.getElementById('modalConfirm').onclick = executeDelete;
}

function closeModal() {
  document.getElementById('modalOverlay').style.display = 'none';
  deleteTargetId = null;
}

async function executeDelete() {
  if (!deleteTargetId) return;
  const idToDelete = deleteTargetId; // capture BEFORE closeModal() nullifies it
  closeModal();

  const data = await apiFetch('/api/transactions/' + idToDelete, { method: 'DELETE' });
  if (data && data.success) {
    toast('Transaction deleted', 'success');
    // Remove row from DOM
    const row = document.getElementById('row-' + idToDelete);
    if (row) row.remove();
    // Re-render the current page data
    if (currentPage === 'ledger')    renderLedger();
    if (currentPage === 'autopay')   loadAutopay();
    if (currentPage === 'dashboard') loadDashboard();
  } else {
    toast('Failed to delete', 'error');
  }
}

// ─── Toast ────────────────────────────────────────────────────────────────────

function toast(msg, type = 'info') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast ' + type;
  clearTimeout(toastTimer);
  // Force reflow to restart animation if already showing
  void el.offsetWidth;
  el.classList.add('show');
  toastTimer = setTimeout(() => { el.classList.remove('show'); }, 3200);
}

// ─── Close modal on overlay click ────────────────────────────────────────────

document.getElementById('modalOverlay').addEventListener('click', function(e) {
  if (e.target === this) closeModal();
});

// ─── Utility ─────────────────────────────────────────────────────────────────

function fmtNum(n) {
  return Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function esc(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ─── Export CSV ──────────────────────────────────────────────────────────────

function exportCSV() {
  if (!allTx || allTx.length === 0) {
    toast('No transactions to export', 'error');
    return;
  }
  let csv = 'Date,Type,Amount,Company,Category,Reason\n';
  allTx.forEach(tx => {
    let row = [
      tx.tx_date,
      tx.type,
      tx.amount,
      '"' + (tx.company || '').replace(/"/g, '""') + '"',
      '"' + (tx.category || '').replace(/"/g, '""') + '"',
      '"' + (tx.reason || '').replace(/"/g, '""') + '"'
    ];
    csv += row.join(',') + '\n';
  });

  const blob = new Blob([csv], { type: 'text/csv' });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.setAttribute('href', url);
  a.setAttribute('download', 'exora_ledger.csv');
  a.click();
}

// ─── Settings / Password API ─────────────────────────────────────────────────

function togglePw(inputId, btn) {
  const input = document.getElementById(inputId);
  if (input.type === 'password') {
    input.type = 'text';
    btn.textContent = '🙈';
  } else {
    input.type = 'password';
    btn.textContent = '👁';
  }
}

async function changePassword() {
  const current_pw = document.getElementById('pwCurrent').value;
  const new_pw = document.getElementById('pwNew').value;
  const confirm = document.getElementById('pwConfirm').value;

  if (!current_pw || !new_pw) return toast('Please enter passwords', 'error');
  if (new_pw !== confirm) return toast('New passwords do not match', 'error');

  const data = await apiFetch('/api/password', {
    method: 'PUT',
    body: JSON.stringify({ current_pw, new_pw })
  });

  if (data && data.success) {
    toast('Password changed successfully!', 'success');
    document.getElementById('pwCurrent').value = '';
    document.getElementById('pwNew').value = '';
    document.getElementById('pwConfirm').value = '';
  } else {
    toast(data ? data.message : 'Failed to change password', 'error');
  }
}

// ─── Chart JS ────────────────────────────────────────────────────────────────

let trendChartInstance = null;

async function loadTrendChart() {
  const data = await apiFetch('/api/transactions?limit=1000'); // Get more data for trend
  if (!data || !data.transactions) return;

  const txs = data.transactions.reverse(); // chronological order
  const grouped = {};

  // Group by (Year-Month)
  txs.forEach(tx => {
    const key = tx.tx_date.substring(0, 7); // "YYYY-MM"
    if (!grouped[key]) grouped[key] = { in: 0, out: 0 };
    if (tx.type === 'in') grouped[key].in += tx.amount;
    if (tx.type === 'out' || tx.type === 'auto') grouped[key].out += tx.amount;
  });

  const labels = Object.keys(grouped).sort();
  const inData = labels.map(l => grouped[l].in);
  const outData = labels.map(l => grouped[l].out);

  const ctx = document.getElementById('trendChart').getContext('2d');
  if (trendChartInstance) trendChartInstance.destroy();

  trendChartInstance = new Chart(ctx, {
    type: 'line',
    data: {
      labels: labels.map(l => {
        const d = new Date(l + '-01');
        return d.toLocaleDateString('en-IN', { month: 'short', year:'2-digit' });
      }),
      datasets: [
        {
          label: 'Inflow',
          data: inData,
          borderColor: '#34d399',
          backgroundColor: 'rgba(52, 211, 153, 0.1)',
          fill: true,
          tension: 0.4
        },
        {
          label: 'Outflow',
          data: outData,
          borderColor: '#f87171',
          backgroundColor: 'rgba(248, 113, 113, 0.1)',
          fill: true,
          tension: 0.4
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { labels: { color: '#e8e0f5' } }
      },
      scales: {
        x: { grid: { color: 'rgba(170,68,255,0.1)' }, ticks: { color: '#a0a0b0' } },
        y: { grid: { color: 'rgba(170,68,255,0.1)' }, ticks: { color: '#a0a0b0' } }
      }
    }
  });
}

// ─── Budgets API ─────────────────────────────────────────────────────────────

async function loadBudgets() {
  // Populate dropdown
  const catSelect = document.getElementById('budgetCat');
  if (catSelect.options.length === 1) {
    const catsData = await apiFetch('/api/categories');
    if (catsData) {
      catsData.forEach(c => {
        const opt = document.createElement('option');
        opt.value = c; opt.textContent = c;
        catSelect.appendChild(opt);
      });
    }
  }

  const budgets = await apiFetch('/api/budgets');
  const dbData = await apiFetch('/api/transactions?limit=1000');
  
  if (!budgets || !dbData) return;

  const txs = dbData.transactions;
  const currentMonth = new Date().toISOString().substring(0, 7);
  
  const spent = {};
  txs.forEach(tx => {
    if ((tx.type === 'out' || tx.type === 'auto') && tx.tx_date.startsWith(currentMonth)) {
      if (!spent[tx.category]) spent[tx.category] = 0;
      spent[tx.category] += tx.amount;
    }
  });

  const list = document.getElementById('budgetStatusList');
  if (budgets.length === 0) {
    list.innerHTML = '<div class="empty"><div class="empty-icon">⚲</div>No budgets set.</div>';
    return;
  }

  let html = '';
  budgets.forEach(b => {
    const s = spent[b.category] || 0;
    const pct = Math.min(100, (s / b.monthly_limit) * 100);
    const color = pct >= 100 ? 'var(--red)' : (pct > 80 ? '#f59e0b' : 'var(--purple)');
    html += `
      <div class="budget-item">
        <div class="budget-head">
          <span class="budget-cat">${esc(b.category)}</span>
          <span class="budget-spent">₹${fmtNum(s)} / ₹${fmtNum(b.monthly_limit)}</span>
        </div>
        <div class="budget-bar-bg">
          <div class="budget-bar-fill" style="width:${pct}%; background:${color}"></div>
        </div>
        <div class="budget-meta">
          <span class="budget-alert" style="color:${color}">${pct.toFixed(0)}% Used</span>
          <button class="link-btn" style="color:var(--red)" onclick="deleteBudget('${esc(b.category)}')">Remove</button>
        </div>
      </div>
    `;
  });
  list.innerHTML = html;
}

async function saveBudget() {
  const category = document.getElementById('budgetCat').value;
  const limit = document.getElementById('budgetLimit').value;

  if (!category || !limit) return toast('Category and limit required', 'error');

  const data = await apiFetch('/api/budgets', {
    method: 'POST',
    body: JSON.stringify({ category, limit })
  });

  if (data && data.success) {
    toast('Budget saved', 'success');
    document.getElementById('budgetCat').value = '';
    document.getElementById('budgetLimit').value = '';
    loadBudgets();
  } else {
    toast(data ? data.message : 'Error saving budget', 'error');
  }
}

async function deleteBudget(category) {
  if (!confirm('Remove budget for ' + category + '?')) return;
  const data = await apiFetch('/api/budgets/' + encodeURIComponent(category), { method: 'DELETE' });
  if (data && data.success) {
    toast('Budget removed', 'success');
    loadBudgets();
  }
}
