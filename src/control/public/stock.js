// Stock update from the supplier's PDF. Shares byId, api, token, notice and submitting with app.js.
const stockUi = { file: null, plan: null, choices: new Map() };
const units = value => `${value} un.`;
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const reais = value => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function stockMessage(text, kind = '') {
  const target = byId('stock-message');
  target.hidden = !text;
  target.textContent = text;
  target.className = `notice ${kind}`;
}

async function stockRequest(route, headers, body) {
  if (!token) token = (await api('session')).token;
  const response = await fetch(`/api/${route}`, { method: 'POST', cache: 'no-store', headers: { ...headers, 'x-control-token': token }, body });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 403) token = null;
    throw Object.assign(new Error(data.error || 'O painel não respondeu. Tente de novo.'), { changed: data.changed === true });
  }
  return data;
}

function suggestDay(name) {
  const found = name.match(/(\d{1,2})[.\-_](\d{1,2})[.\-_](\d{2}|\d{4})(?!\d)/);
  if (!found) return;
  const [, day, month, year] = found;
  byId('stock-day').value = `${year.length === 2 ? `20${year}` : year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

/** The moment the PDF was made, which is when the supplier's sheet stopped counting sales. */
function pdfCreatedAt(content) {
  const found = content.match(/\/CreationDate\s*\(D:(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(?:Z|([+-]\d\d)'?(\d\d)?)?/);
  if (!found) return null;
  const [text, year, month, day, hour, minute, second, offsetHour, offsetMinute = '00'] = found;
  const zone = offsetHour ? `${offsetHour}:${offsetMinute}` : text.endsWith('Z') ? 'Z' : '';
  const created = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}${zone}`);
  return Number.isNaN(created.getTime()) ? null : created;
}

async function suggestMoment(file) {
  byId('stock-day').value = byId('stock-time').value = '';
  suggestDay(file.name);
  const created = pdfCreatedAt(new TextDecoder('latin1').decode(await file.arrayBuffer().catch(() => new ArrayBuffer(0))));
  // Another file or a typed time wins over a suggestion that arrives late.
  if (stockUi.file !== file || byId('stock-time').value) return;
  const pad = value => String(value).padStart(2, '0');
  const day = created && `${created.getFullYear()}-${pad(created.getMonth() + 1)}-${pad(created.getDate())}`;
  const named = byId('stock-day').value;
  // A list printed on another day does not say when its sales stopped.
  if (!day || (named && named !== day)) {
    byId('stock-moment').textContent = `${day ? 'Este PDF foi feito em outro dia' : 'Este PDF não traz a hora em que foi feito'}. Informe até que dia e hora as vendas estavam lançadas na lista.`;
    return;
  }
  byId('stock-day').value = day;
  byId('stock-time').value = `${pad(created.getHours())}:${pad(created.getMinutes())}`;
  byId('stock-moment').textContent = 'Dia e hora preenchidos pelo PDF. Corrija só se a lista estava sem as últimas vendas.';
}

async function readStock(message = '') {
  const counted = new Date(`${byId('stock-day').value}T${byId('stock-time').value}`);
  if (!stockUi.file || Number.isNaN(counted.getTime())) return stockMessage('Escolha o PDF e informe até que dia e hora as vendas estavam lançadas na lista.', 'warning');
  const previous = stockUi.plan;
  setStockBusy('Lendo o PDF…');
  try {
    const plan = await stockRequest('stock-preview', {
      'content-type': 'application/pdf', 'x-counted-at': counted.toISOString(), 'x-counted-day': byId('stock-day').value,
      'x-file-name': encodeURIComponent(stockUi.file.name),
    }, stockUi.file);
    // Keep a choice only when that line is exactly the same as before.
    for (const index of [...stockUi.choices.keys()]) {
      if (!previous || JSON.stringify(previous.rows[index]) !== JSON.stringify(plan.rows[index])) stockUi.choices.delete(index);
    }
    stockUi.plan = plan;
    renderStock();
    stockMessage(message, 'warning');
  } catch (error) { clearStock(); stockMessage(error.message, 'error'); }
  finally { setStockBusy(''); }
}

function clearStock() {
  stockUi.plan = null;
  stockUi.choices.clear();
  byId('stock-review').hidden = true;
}
function setStockBusy(text) {
  submitting = !!text;
  updateButtons();
  byId('stock-read').disabled = !!text;
  for (const field of byId('stock-review').querySelectorAll('select, input, button')) field.disabled = !!text;
  byId('stock-progress').textContent = text;
  if (!text) updateStockSummary();
}

function stockGroup(title, hint, rows, open, build) {
  if (!rows.length) return null;
  const group = element('details', 'stock-group');
  group.open = open;
  const summary = element('summary');
  summary.append(element('strong', '', title), element('span', 'stock-count', String(rows.length)), element('small', '', hint));
  const list = element('ul', 'stock-list');
  list.append(...rows.map(build));
  group.append(summary, list);
  return group;
}
function stockLine(name, detail, value, kind) {
  const line = element('li', 'stock-line');
  const text = element('div');
  text.append(element('strong', '', name));
  if (detail) text.append(element('small', '', detail));
  line.append(text, element('span', `stock-value ${kind || ''}`, value));
  return line;
}
const optionText = option => `${option.from} → ${option.to}${option.note ? ` (${option.note})` : ''}`;

function decisionLine(row) {
  const line = element('li', 'stock-line stock-decision');
  const text = element('div');
  text.append(element('strong', '', row.name), element('small', '', row.reason || 'Não achei este pneu no cadastro. Pode ser novo ou estar com outro nome.'));
  const field = element('div', 'stock-choice');
  const select = element('select');
  select.setAttribute('aria-label', `O que fazer com ${row.name}`);
  const add = (value, label, parent = select) => { const item = element('option', '', label); item.value = value; parent.append(item); };
  add('', 'Escolha…');
  if (row.status === 'new') {
    add('create', 'É pneu novo: cadastrar');
    if (row.options.length) {
      const group = element('optgroup');
      group.label = 'É um destes que já existem';
      row.options.forEach((option, index) => add(String(index), `${option.label}: ${optionText(option)}`, group));
      select.append(group);
    }
  } else row.options.forEach((option, index) => add(String(index), `${option.label}: ${optionText(option)}`));
  add('skip', 'Não mexer neste');
  const form = element('div', 'stock-new');
  form.hidden = true;
  const inputs = {};
  if (row.create) {
    for (const [key, label] of [['reference', 'Medida'], ['description', 'Nome']]) {
      const wrapper = element('label', '', label);
      inputs[key] = element('input');
      inputs[key].value = row.create[key];
      inputs[key].maxLength = key === 'reference' ? 40 : 120;
      wrapper.append(inputs[key]);
      form.append(wrapper);
    }
    if (stockUi.plan.locations) {
      const wrapper = element('label', '', 'Local');
      inputs.stockLocation = element('select');
      for (const [value, label] of [['', 'Sem local'], ['W3', 'W3'], ['PMAIS', 'PMAIS'], ['CG', 'CG']]) add(value, label, inputs.stockLocation);
      wrapper.append(inputs.stockLocation);
      form.append(wrapper);
    }
    form.append(element('small', '', `Entra com ${units(row.left)} e os preços do PDF: ${reais(row.create.cashPrice)} à vista, ${reais(row.create.creditPrice)} em 6x e ${reais(row.create.tenInstallmentPrice)} em 10x.`));
  }
  const save = () => {
    form.hidden = select.value !== 'create';
    line.classList.toggle('decided', !!select.value);
    if (!select.value) stockUi.choices.delete(row.index);
    else stockUi.choices.set(row.index, { value: select.value,
      ...Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value])) });
    updateStockSummary();
  };
  const kept = stockUi.choices.get(row.index);
  if (kept) {
    select.value = kept.value;
    for (const [key, input] of Object.entries(inputs)) if (kept[key] !== undefined) input.value = kept[key];
  }
  form.hidden = select.value !== 'create';
  line.classList.toggle('decided', !!select.value);
  line.addEventListener('input', save);
  field.append(select, form);
  line.append(text, element('span', 'stock-value', `PDF: ${row.left}`), field);
  return line;
}

function renderStock() {
  const { rows, absent, warnings } = stockUi.plan;
  const pending = rows.filter(row => ['decide', 'new'].includes(row.status));
  const ready = rows.filter(row => row.status === 'ready');
  const changing = ready.filter(row => row.options[0].from !== row.options[0].to);
  const same = ready.filter(row => row.options[0].from === row.options[0].to);
  const blocked = rows.filter(row => row.status === 'blocked');
  const target = byId('stock-groups');
  target.replaceChildren();
  byId('stock-warnings').replaceChildren(...warnings.map(warning => element('li', '', warning)));
  byId('stock-warnings').hidden = !warnings.length;
  const decisions = stockGroup('Precisa da sua decisão', 'O painel não adivinha. Escolha em cada um.', pending, true, decisionLine);
  if (decisions) {
    const shortcuts = element('div', 'stock-shortcuts');
    const shortcut = (label, matches, value) => {
      const count = pending.filter(row => matches(row) && !stockUi.choices.has(row.index)).length;
      if (!count) return;
      const button = element('button', 'button secondary', `${label} (${count})`);
      button.type = 'button';
      button.addEventListener('click', () => {
        for (const row of pending) if (matches(row) && !stockUi.choices.has(row.index)) stockUi.choices.set(row.index, { value });
        renderStock();
      });
      shortcuts.append(button);
    };
    shortcut('Não mexer nos desconhecidos com 0 no PDF', row => row.status === 'new' && row.left === 0, 'skip');
    if (shortcuts.childElementCount) decisions.querySelector('summary').after(shortcuts);
  }
  target.append(...[
    decisions,
    stockGroup('Não consegui conferir', 'Ficam como estão. Acerte pelo WhatsApp se precisar.', blocked, true, row => stockLine(row.name, row.reason, `PDF: ${row.left}`, 'warning')),
    stockGroup('Vão mudar', 'Reconhecidos com certeza.', changing, false, row => {
      const [option] = row.options;
      return stockLine(option.label, `No PDF: ${row.name}`, optionText(option), option.to > option.from ? 'up' : 'down');
    }),
    stockGroup('Já estão certos', 'Nada muda.', same, false, row => stockLine(row.options[0].label, '', units(row.left))),
    stockGroup('Estão no cadastro, mas não no PDF', 'Ficam como estão. Confira se algum acabou.', absent, false, product => stockLine(product.label, '', units(product.stock))),
  ].filter(Boolean));
  byId('stock-review').hidden = false;
  updateStockSummary();
}

function stockTotals() {
  const { rows, currentStock } = stockUi.plan;
  let missing = 0, changed = 0, created = 0, total = currentStock;
  for (const row of rows) {
    const choice = stockUi.choices.get(row.index);
    if (['decide', 'new'].includes(row.status) && !choice) missing += 1;
    if (choice?.value === 'create') { created += 1; total += row.left; }
    const option = row.status === 'ready' ? row.options[0] : row.options[Number(choice?.value || NaN)];
    if (option && option.from !== option.to) { changed += 1; total += option.to - option.from; }
  }
  return { missing, changed, created, total };
}
function updateStockSummary() {
  if (!stockUi.plan) return;
  const { missing, changed, created, total } = stockTotals();
  byId('stock-summary').textContent = `${plural(changed, 'pneu muda', 'pneus mudam')}, ${plural(created, 'pneu novo', 'pneus novos')}. Estoque total: ${stockUi.plan.currentStock} → ${total} un.`;
  byId('stock-missing').textContent = missing ? `${missing === 1 ? 'Falta' : 'Faltam'} ${plural(missing, 'decisão', 'decisões')} para liberar o botão.` : 'Tudo decidido.';
  byId('stock-apply').disabled = submitting || missing > 0 || changed + created === 0;
}

function confirmStock() {
  const { changed, created, total } = stockTotals();
  const dialog = byId('confirm-dialog');
  byId('dialog-title').textContent = 'Atualizar o estoque?';
  byId('dialog-description').textContent = `Loja: ${stockUi.plan.unitName}. ${plural(changed, 'pneu muda', 'pneus mudam')} e ${plural(created, 'pneu novo entra', 'pneus novos entram')}. O total vai de ${stockUi.plan.currentStock} para ${total} un. O bot para por alguns instantes, o painel faz o backup, grava tudo de uma vez e religa o bot. Confira se ninguém está registrando venda agora.`;
  dialog.returnValue = '';
  return new Promise(resolve => { dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true }); dialog.showModal(); });
}

async function applyStock() {
  if (submitting || !await confirmStock()) return;
  const decisions = [...stockUi.choices].map(([index, choice]) => {
    if (choice.value === 'skip') return { index, action: 'skip' };
    if (choice.value === 'create') {
      const { create } = stockUi.plan.rows[index];
      return { index, action: 'create', reference: choice.reference ?? create.reference, description: choice.description ?? create.description, stockLocation: choice.stockLocation || null };
    }
    const option = stockUi.plan.rows[index].options[Number(choice.value)];
    return { index, action: 'set', productId: option.productId, to: option.to };
  });
  setStockBusy('Fazendo o backup e gravando. Não feche o painel…');
  let reread = '';
  try {
    const result = await stockRequest('stock-apply', { 'content-type': 'application/json' },
      JSON.stringify({ confirmed: true, fingerprint: stockUi.plan.fingerprint, decisions }));
    clearStock();
    byId('stock-form').reset();
    stockUi.file = null;
    stockMessage(result.message, result.startFailed ? 'warning' : 'success');
  } catch (error) {
    stockMessage(error.message, 'error');
    if (error.changed) reread = error.message;
  } finally { setStockBusy(''); void refresh(); }
  if (reread) await readStock(reread);
}

byId('stock-file').addEventListener('change', event => {
  stockUi.file = event.target.files[0] ?? null;
  clearStock();
  stockMessage('');
  if (stockUi.file) void suggestMoment(stockUi.file);
});
for (const id of ['stock-day', 'stock-time']) byId(id).addEventListener('change', clearStock);
byId('stock-form').addEventListener('submit', event => { event.preventDefault(); if (!submitting) void readStock(); });
byId('stock-apply').addEventListener('click', () => { void applyStock(); });
