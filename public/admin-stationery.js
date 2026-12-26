/* ══════════════════════════════════
   PRODUTOS DE PAPELARIA
   ══════════════════════════════════ */

let stationeryProducts = [];

function stationeryMoney(cents) {
  return (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function stationeryCents(value) {
  const raw = String(value ?? '').trim();
  const normalized = raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw;
  const number = Number(normalized);
  return Number.isFinite(number) && number >= 0 ? Math.round(number * 100) : 0;
}

function stationeryPercent(value) {
  return `${Number(value || 0).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

function stationeryReadMaterials() {
  return [...document.querySelectorAll('.stationery-material-row')].map(row => ({
    name: row.querySelector('.stationery-material-name')?.value.trim() || '',
    quantity: Number(row.querySelector('.stationery-material-quantity')?.value || 0),
    unit_cost_cents: stationeryCents(row.querySelector('.stationery-material-cost')?.value),
  }));
}

function renderStationeryMaterials(materials = [{ name: '', quantity: 1, unit_cost_cents: 0 }]) {
  const host = document.getElementById('stationery-materials');
  if (!host) return;
  host.innerHTML = materials.map((material, index) => `
    <div class="stationery-material-row" data-index="${index}">
      <div class="form-field material-name-field"><label for="stationery-material-name-${index}">Material</label><input class="admin-input stationery-material-name" id="stationery-material-name-${index}" type="text" maxlength="160" value="${esc(material.name)}" placeholder="Ex.: Papel couchê 300 g" /></div>
      <div class="form-field material-quantity-field"><label for="stationery-material-quantity-${index}">Quantidade</label><input class="admin-input stationery-material-quantity" id="stationery-material-quantity-${index}" type="number" min="0.001" step="0.001" value="${Number(material.quantity || 0)}" oninput="updateStationeryPreview()" /></div>
      <div class="form-field material-cost-field"><label for="stationery-material-cost-${index}">Custo unitário</label><div class="stationery-money-input compact"><span>R$</span><input class="admin-input stationery-material-cost" id="stationery-material-cost-${index}" type="number" min="0" step="0.01" value="${(Number(material.unit_cost_cents || 0) / 100).toFixed(2)}" oninput="updateStationeryPreview()" /></div></div>
      <div class="stationery-material-total-wrap"><span>Total</span><strong class="stationery-material-total">R$ 0,00</strong></div>
      <button type="button" class="btn-icon stationery-remove-material" onclick="removeStationeryMaterial(${index})" title="Remover material">✕</button>
    </div>`).join('');
  updateStationeryPreview();
}

function addStationeryMaterial() {
  const materials = stationeryReadMaterials();
  materials.push({ name: '', quantity: 1, unit_cost_cents: 0 });
  renderStationeryMaterials(materials);
  document.querySelector('.stationery-material-row:last-child .stationery-material-name')?.focus();
}

function removeStationeryMaterial(index) {
  const materials = stationeryReadMaterials();
  if (materials.length <= 1) return toast('Mantenha pelo menos um material.', true);
  materials.splice(index, 1);
  renderStationeryMaterials(materials);
}

function stationeryTotals() {
  const materials = stationeryReadMaterials();
  const materialCostCents = materials.reduce((sum, material) => sum + Math.round(material.quantity * material.unit_cost_cents), 0);
  const otherCostCents = stationeryCents(getVal('stationery-other-cost'));
  const totalCostCents = materialCostCents + otherCostCents;
  const salePriceCents = stationeryCents(getVal('stationery-sale-price'));
  const profitCents = salePriceCents - totalCostCents;
  const marginPercent = salePriceCents ? (profitCents / salePriceCents) * 100 : 0;
  return { materials, materialCostCents, otherCostCents, totalCostCents, salePriceCents, profitCents, marginPercent };
}

function updateStationeryPreview() {
  const totals = stationeryTotals();
  [...document.querySelectorAll('.stationery-material-row')].forEach((row, index) => {
    const material = totals.materials[index];
    const total = row.querySelector('.stationery-material-total');
    if (total) total.textContent = stationeryMoney(Math.round((material?.quantity || 0) * (material?.unit_cost_cents || 0)));
  });
  const preview = document.getElementById('stationery-preview');
  if (!preview) return;
  const profitClass = totals.profitCents >= 0 ? 'positive' : 'negative';
  preview.innerHTML = `
    <div><span>Materiais</span><strong>${stationeryMoney(totals.materialCostCents)}</strong></div>
    <div><span>Outros custos</span><strong>${stationeryMoney(totals.otherCostCents)}</strong></div>
    <div><span>Custo do produto</span><strong>${stationeryMoney(totals.totalCostCents)}</strong></div>
    <div><span>Valor de venda</span><strong>${stationeryMoney(totals.salePriceCents)}</strong></div>
    <div class="stationery-profit-preview ${profitClass}"><span>Lucro estimado</span><strong>${stationeryMoney(totals.profitCents)} <small>(${stationeryPercent(totals.marginPercent)})</small></strong></div>`;
}

function openNewStationeryProduct() {
  document.getElementById('stationery-form').reset();
  setVal('stationery-id', '');
  setVal('stationery-other-cost', '0');
  document.getElementById('stationery-form-title').textContent = 'Novo produto';
  document.getElementById('stationery-submit').textContent = 'Salvar produto';
  renderStationeryMaterials();
  const panel = document.getElementById('stationery-form-panel');
  if (!panel.classList.contains('open')) togglePanel('stationery-form-panel');
  document.getElementById('stationery-name')?.focus();
}

function closeStationeryForm() {
  const panel = document.getElementById('stationery-form-panel');
  if (panel?.classList.contains('open')) togglePanel('stationery-form-panel');
}

function editStationeryProduct(id) {
  const product = stationeryProducts.find(item => item.id === id);
  if (!product) return;
  setVal('stationery-id', product.id);
  setVal('stationery-name', product.name);
  setVal('stationery-notes', product.notes || '');
  setVal('stationery-other-cost', (Number(product.other_cost_cents || 0) / 100).toFixed(2));
  setVal('stationery-sale-price', (Number(product.sale_price_cents || 0) / 100).toFixed(2));
  document.getElementById('stationery-form-title').textContent = 'Editar produto';
  document.getElementById('stationery-submit').textContent = 'Salvar alterações';
  renderStationeryMaterials(product.materials?.length ? product.materials : undefined);
  const panel = document.getElementById('stationery-form-panel');
  if (!panel.classList.contains('open')) togglePanel('stationery-form-panel');
  document.getElementById('stationery-name')?.focus();
}

async function submitStationeryProduct(event) {
  event.preventDefault();
  const totals = stationeryTotals();
  if (totals.materials.some(material => !material.name || material.quantity <= 0)) return toast('Preencha nome e quantidade de todos os materiais.', true);
  const id = getVal('stationery-id');
  const body = {
    id: id ? Number(id) : undefined,
    name: getVal('stationery-name'),
    notes: getVal('stationery-notes'),
    materials: totals.materials,
    other_cost_cents: totals.otherCostCents,
    sale_price_cents: totals.salePriceCents,
  };
  const res = await authFetch('/api/admin/stationery', { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) });
  if (!res?.ok) {
    const data = await res?.json().catch(() => ({}));
    return toast(data?.error || 'Não foi possível salvar o produto.', true);
  }
  toast(id ? 'Produto atualizado ✓' : 'Produto cadastrado ✓');
  closeStationeryForm();
  await loadStationeryProducts();
}

async function deleteStationeryProduct(id) {
  const product = stationeryProducts.find(item => item.id === id);
  if (!product || !window.confirm(`Remover o produto “${product.name}” da lista?`)) return;
  const res = await authFetch(`/api/admin/stationery?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (res?.ok) { toast('Produto removido'); await loadStationeryProducts(); }
  else toast('Não foi possível remover o produto.', true);
}

function renderStationerySummary(items) {
  const host = document.getElementById('stationery-summary');
  if (!host) return;
  const totalCost = items.reduce((sum, item) => sum + Number(item.total_cost_cents || 0), 0);
  const totalProfit = items.reduce((sum, item) => sum + Number(item.profit_cents || 0), 0);
  const averageMargin = items.length ? items.reduce((sum, item) => sum + Number(item.margin_percent || 0), 0) / items.length : 0;
  host.innerHTML = `<div class="stationery-summary-card"><span>Produtos cadastrados</span><strong>${items.length}</strong><small>ativos na papelaria</small></div><div class="stationery-summary-card"><span>Custo total dos produtos</span><strong>${stationeryMoney(totalCost)}</strong><small>soma dos custos cadastrados</small></div><div class="stationery-summary-card ${totalProfit >= 0 ? 'positive' : 'negative'}"><span>Lucro potencial</span><strong>${stationeryMoney(totalProfit)}</strong><small>vendendo uma unidade de cada</small></div><div class="stationery-summary-card"><span>Margem média</span><strong>${stationeryPercent(averageMargin)}</strong><small>média dos produtos</small></div>`;
}

function filterStationeryProducts() {
  const query = getVal('stationery-search');
  const items = stationeryProducts.filter(product => matchesSearch([product.name, product.notes, ...(product.materials || []).map(material => material.name)], query));
  renderStationeryTable(items);
}

function renderStationeryTable(items) {
  const tbody = document.getElementById('stationery-tbody');
  const count = document.getElementById('stationery-count');
  if (!tbody) return;
  if (count) count.textContent = `${items.length} produto${items.length === 1 ? '' : 's'}`;
  tbody.innerHTML = items.length ? items.map(product => {
    const profitClass = product.profit_cents >= 0 ? 'positive' : 'negative';
    const materials = (product.materials || []).map(material => `<span>${esc(material.name)} <small>(${Number(material.quantity).toLocaleString('pt-BR')}×)</small></span>`).join('');
    return `<tr><td><strong>${esc(product.name)}</strong>${product.notes ? `<br><small>${esc(product.notes)}</small>` : ''}</td><td><div class="stationery-material-list">${materials}</div></td><td>${stationeryMoney(product.total_cost_cents)}</td><td>${stationeryMoney(product.sale_price_cents)}</td><td class="stationery-profit-cell ${profitClass}"><strong>${stationeryMoney(product.profit_cents)}</strong></td><td>${stationeryPercent(product.margin_percent)}</td><td><div class="table-actions"><button class="btn-secondary small" onclick="editStationeryProduct(${product.id})">Editar</button><button class="btn-danger small" onclick="deleteStationeryProduct(${product.id})">Remover</button></div></td></tr>`;
  }).join('') : '<tr><td colspan="7" style="text-align:center;padding:28px;color:var(--text3)">Nenhum produto cadastrado.</td></tr>';
}

async function loadStationeryProducts() {
  const res = await authFetch('/api/admin/stationery');
  if (!res) return;
  const data = await res.json();
  stationeryProducts = data.products || [];
  renderStationerySummary(stationeryProducts);
  filterStationeryProducts();
}
