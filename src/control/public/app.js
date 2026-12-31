const byId = id => document.getElementById(id);
const unavailable = 'Não disponível';
const date = value => value ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value)) : unavailable;
const time = value => new Intl.DateTimeFormat('pt-BR', { timeStyle: 'medium' }).format(new Date(value));
const logTime = value => new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(value)).replace(',', '');
let token = null;
let submitting = false;
let snapshot = null;
let logs = [];
let level = 'ALL';
let pairingRevision = null;
let pairingExpiresAt = 0;
let pairingRefreshing = false;
let changesShown = '';

function clearPairing(state = 'unavailable', demo = false) {
  const canvas = byId('pairing-qr');
  canvas.hidden = true; canvas.width = 0; canvas.height = 0;
  delete canvas.dataset.revision;
  pairingRevision = null; pairingExpiresAt = 0;
  byId('pairing-empty').hidden = false;
  document.querySelector('.pairing-card').dataset.state = state;
  const labels = { unavailable: ['Não disponível', 'neutral'], waiting: ['Aguardando QR', 'neutral'], authenticated: ['Autenticado', 'success'], connected: ['Conectado', 'success'] };
  badge('pairing-badge', ...(labels[state] || labels.unavailable));
  byId('pairing-note').textContent = state === 'connected' ? 'WhatsApp conectado. O QR anterior foi apagado.' : state === 'authenticated' ? 'Autenticação recebida. Aguarde a sincronização do WhatsApp.' : state === 'waiting' ? 'Aguardando um novo QR enviado pelo WhatsApp.' : 'QR indisponível. O bot atualizado precisa estar em execução.';
  byId('pairing-instructions').textContent = demo ? 'Demonstração do laboratório: este QR não autentica uma conta WhatsApp.' : 'No celular: WhatsApp → Aparelhos conectados → Conectar um aparelho.';
}

function renderPairing(data) {
  if (data?.state !== 'qr') { clearPairing(data?.state, data?.demonstration === true); return; }
  const rows = data.rows;
  if (typeof data.revision !== 'string' || !/^[a-f0-9-]{36}$/.test(data.revision) ||
    !Number.isFinite(data.expiresAt) || data.expiresAt <= Date.now() || data.expiresAt > Date.now() + 60000 ||
    !Array.isArray(rows) || rows.length < 21 || rows.length > 177 || (rows.length - 21) % 4 !== 0 ||
    rows.some(row => typeof row !== 'string' || row.length !== rows.length || !/^[01]+$/.test(row))) { clearPairing(); return; }
  const canvas = byId('pairing-qr');
  if (pairingRevision !== data.revision) {
    canvas.hidden = true;
    const scale = Math.max(4, Math.floor(320 / (rows.length + 8)));
    canvas.width = canvas.height = (rows.length + 8) * scale;
    const context = canvas.getContext('2d');
    if (!context) { clearPairing(); return; }
    context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#000';
    rows.forEach((row, y) => { for (let x = 0; x < row.length; x += 1) if (row[x] === '1') context.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale); });
    pairingRevision = data.revision;
    canvas.dataset.revision = data.revision;
  }
  pairingExpiresAt = data.expiresAt;
  canvas.hidden = false;
  byId('pairing-empty').hidden = true;
  document.querySelector('.pairing-card').dataset.state = 'qr';
  badge('pairing-badge', data.demonstration === true ? 'QR de demonstração' : 'Escaneie o QR atual', 'warning');
  byId('pairing-instructions').textContent = data.demonstration === true ? 'Demonstração do laboratório: este QR não autentica uma conta WhatsApp.' : 'No celular: WhatsApp → Aparelhos conectados → Conectar um aparelho.';
  byId('pairing-note').textContent = 'Quando chegar um novo QR, esta imagem será apagada e substituída automaticamente.';
}

async function refreshPairing() {
  if (pairingRefreshing || document.hidden) return;
  pairingRefreshing = true;
  try {
    if (!token) token = (await api('session', { signal: AbortSignal.timeout(2500) })).token;
    const data = await api('pairing', { method: 'POST', headers: { 'content-type': 'application/json', 'x-control-token': token }, body: '{}', signal: AbortSignal.timeout(2500) });
    if (!document.hidden) renderPairing(data);
  } catch { token = null; clearPairing(); }
  finally { pairingRefreshing = false; }
}

async function api(route, options) {
  const response = await fetch(`/api/${route}`, { cache: 'no-store', ...options });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Falha na comunicação com o painel.');
  return data;
}
function badge(id, text, kind) { const target = byId(id); target.textContent = text; target.className = `badge ${kind}`; }
function connection(online) {
  for (const id of ['sync-dot', 'panel-dot']) byId(id).classList.toggle('offline', !online);
  byId('panel-state').textContent = online ? 'Painel conectado' : 'Painel sem resposta';
}
function health(tone, title, detail, canStart = false) {
  const target = byId('health');
  target.dataset.tone = tone;
  byId('health-title').textContent = title;
  byId('health-detail').textContent = detail;
  target.querySelector('.health-action').hidden = !canStart;
}
const elapsed = (from, to) => { const seconds = Math.max(0, Math.floor((new Date(to) - new Date(from)) / 1000)); return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}min ${seconds % 60}s`; };
function showUpdateProgress(data) {
  const progress = data.updateProgress;
  byId('update-progress').hidden = !progress;
  if (progress) {
    const { state, stages, stage } = progress;
    const failed = state === 'failed';
    const title = state === 'running' ? `Etapa ${stage + 1} de ${stages.length}: ${stages[stage]}`
      : failed ? `A atualização parou em: ${stages[stage]}` : 'Atualização concluída';
    // Rewriting the same text would make screen readers repeat it every poll.
    if (byId('update-progress-title').textContent !== title) byId('update-progress-title').textContent = title;
    byId('update-progress').dataset.state = state;
    byId('update-progress-time').textContent = state === 'running' ? `Há ${elapsed(progress.startedAt, Date.now())}` : `Levou ${elapsed(progress.startedAt, progress.finishedAt)}`;
    byId('update-progress-bar').max = stages.length;
    byId('update-progress-bar').value = state === 'done' ? stages.length : stage + (failed ? 0 : .5);
    byId('update-stages').replaceChildren(...stages.map((label, index) => {
      const item = document.createElement('li');
      const status = state === 'done' || index < stage ? 'done' : index > stage ? 'waiting' : failed ? 'failed' : 'running';
      item.className = status;
      item.textContent = label;
      const spoken = document.createElement('span'); spoken.className = 'visually-hidden';
      spoken.textContent = { done: ' (feito)', waiting: ' (falta)', failed: ' (falhou)', running: ' (em andamento)' }[status];
      item.append(spoken);
      return item;
    }));
    byId('update-progress-note').textContent = state === 'running' ? 'Não feche o painel nem desligue o computador. Pode levar alguns minutos.'
      : failed ? progress.error : `Versão ${data.currentCommit?.slice(0, 10) || 'nova'} instalada e conferida. O que precisa reiniciar:`;
    byId('update-restart').hidden = state !== 'done';
    byId('update-restart-bot').textContent = progress.startFailed ? 'não ligou sozinho. Clique em Iniciar e confira os logs.'
      : data.service.state === 'online' ? 'não precisa, o painel já ligou.' : 'está parado. Se ele deve atender, clique em Iniciar.';
  }
  const upcoming = data.update?.available;
  const changes = (upcoming ? data.update.changes : progress?.state === 'running' ? null : data.lastUpdate?.changes) || [];
  byId('update-changes').hidden = !changes.length;
  byId('update-changes-title').textContent = `${upcoming ? 'O que vai mudar' : 'O que mudou na última atualização'} (${changes.length})`;
  byId('update-changes-list').replaceChildren(...changes.map(change => { const item = document.createElement('li'); item.textContent = change; return item; }));
  // Open once per list; afterwards the person decides.
  const key = changes.length ? `${upcoming}:${changes.join()}` : '';
  if (key !== changesShown) { changesShown = key; byId('update-changes').open = upcoming || progress?.state === 'done'; }
}
function lateBackup({ backup, controlMode }) {
  if (!backup || controlMode === 'local') return null;
  if (!backup.createdAt) return 'nenhum backup válido foi encontrado.';
  // The nightly task runs every 24 h; 36 h means at least one night failed.
  return Date.now() - Date.parse(backup.createdAt) > 36 * 60 * 60 * 1000 ? `o último backup é de ${date(backup.createdAt)}.` : null;
}
function showHealth(data) {
  const state = data.service.state;
  const whatsapp = data.whatsappConnected;
  if (data.updateProgress?.state === 'running') return health('warning', 'Atualizando o TireFlow', 'O bot fica parado durante a atualização e volta no final. Acompanhe a barra em Atualizações.');
  if (data.updatePending) return health('error', 'Atualização interrompida', data.updateBlocked || 'Confira o backup e recupere a instalação antes de iniciar o bot.');
  if (state === 'error') return health('error', 'O bot precisa de atenção', data.service.message || 'Confira os logs abaixo para ver o erro.');
  if (state === 'offline') return health('error', 'O bot está parado', 'Os clientes não recebem respostas no WhatsApp até o bot ser iniciado.', data.service.canControl);
  if (state === 'starting') return health('warning', 'O bot está iniciando', 'Aguarde a conexão com o WhatsApp.');
  if (state === 'stopping') return health('warning', 'O bot está parando', 'Aguarde o encerramento do processo.');
  if (state !== 'online') return health('neutral', 'Estado do bot desconhecido', data.service.message || 'O painel não conseguiu consultar o serviço do Windows.');
  if (whatsapp === false) return health('warning', 'WhatsApp desconectado', 'O bot está ligado, mas sem WhatsApp. Escaneie o QR em Conectar WhatsApp.');
  const late = lateBackup(data);
  if (late) return health('warning', 'O backup precisa de atenção', `O bot está funcionando, mas ${late} Clique em Criar backup agora.`);
  if (whatsapp === true) return health('success', 'Tudo funcionando', 'Bot ligado e WhatsApp conectado.');
  return health('neutral', 'Bot ligado', 'Aguardando o bot informar a conexão do WhatsApp.');
}
function notice(message, kind = '') { const target = byId('notice'); target.hidden = false; target.textContent = message; target.className = kind ? `notice ${kind}` : 'notice'; }
function updateButtons() {
  const state = snapshot?.service;
  for (const button of document.querySelectorAll('[data-action]')) {
    const action = button.dataset.action;
    let disabled = submitting || !!snapshot?.busy || !snapshot;
    if (['start', 'stop', 'restart'].includes(action)) {
      disabled ||= !state?.canControl || !['online', 'offline'].includes(state?.state);
      disabled ||= action === 'start' && state?.state !== 'offline';
      disabled ||= action === 'stop' && state?.state !== 'online';
    }
    if (action === 'check-update') disabled ||= !snapshot?.productionBranch;
    if (action === 'apply-update') disabled ||= !!snapshot?.updateBlocked || !snapshot?.update?.available || !['online', 'offline'].includes(state?.state);
    if (action === 'backup') disabled ||= snapshot?.controlMode === 'local';
    if (['start', 'restart', 'backup', 'apply-update'].includes(action)) disabled ||= !!snapshot?.updatePending;
    button.disabled = disabled;
  }
}
function showStatus(data) {
  snapshot = data;
  const localMode = data.controlMode === 'local';
  byId('local-mode-notice').hidden = !localMode;
  const unit = localMode ? 'Bot local' : data.unitName || 'Painel do servidor';
  byId('unit-name').textContent = unit;
  byId('unit-subtitle').textContent = localMode ? 'Bot real rodando neste PC' : 'Painel do servidor TireFlow';
  document.title = `${unit} · TireFlow`;
  if (localMode) document.querySelector('#system .section-heading p').textContent = 'Inicie, pare e reinicie o bot real neste PC.';
  showHealth(data);
  showUpdateProgress(data);
  const updating = data.updateProgress?.state === 'running';
  const labels = { online: ['Online', 'success'], offline: ['Offline', 'neutral'], starting: ['Iniciando', 'warning'], stopping: ['Parando', 'warning'], error: ['Erro', 'error'], unavailable: [unavailable, 'neutral'] };
  badge('service-badge', ...(labels[data.service.state] || labels.unavailable));
  byId('service-description').textContent = data.service.message || ({ online: 'Processo do bot ativo no serviço Windows.', offline: 'Serviço parado. O painel continua disponível.', starting: 'Aguardando o processo do bot iniciar.', stopping: 'Aguardando o encerramento do processo.', error: 'O serviço requer atenção. Confira os logs.' }[data.service.state] || unavailable);
  const whatsapp = data.whatsappConnected;
  badge('whatsapp-badge', whatsapp === true ? 'Conectado' : whatsapp === false ? 'Desconectado' : unavailable, whatsapp === true ? 'success' : whatsapp === false ? 'warning' : 'neutral');
  byId('whatsapp-description').textContent = whatsapp === true ? 'Conexão informada pelo processo ativo do bot.' : whatsapp === false ? 'O bot informou que o WhatsApp está desconectado.' : 'Sem informação recente do processo ativo.';
  const seconds = data.uptimeSeconds;
  byId('uptime').textContent = seconds === null ? unavailable : `${Math.floor(seconds / 86400)}d ${Math.floor(seconds % 86400 / 3600)}h ${Math.floor(seconds % 3600 / 60)}min`;
  byId('service-name').textContent = data.serviceName || unavailable;
  byId('installed-version').textContent = data.currentCommit?.slice(0, 10) || (data.version ? `v${data.version}` : unavailable);
  byId('available-version').parentElement.classList.toggle('has-update', data.update?.available === true);
  byId('update-checked-at').textContent = data.updateCheckedAt
    ? `Última consulta bem-sucedida: ${date(data.updateCheckedAt)}`
    : 'GitHub ainda não consultado nesta sessão.';
  byId('production-branch').textContent = data.productionBranch || 'Branch não configurada';
  const lastUpdate = data.lastUpdate;
  byId('last-update').textContent = lastUpdate ? date(lastUpdate.installedAt) : 'Sem registro pelo painel';
  const lastCommit = lastUpdate ? lastUpdate.commit : data.currentCommit;
  const lastSubject = lastUpdate ? lastUpdate.subject : data.currentSubject;
  byId('last-update-commit').textContent = lastCommit
    ? `${lastCommit.slice(0, 10)}${lastSubject ? ` — ${lastSubject}` : ''}`
    : 'Commit não disponível';
  byId('update-blocked').hidden = updating;
  byId('update-blocked').textContent = data.updateBlocked || (data.update?.available
    ? 'Fazer backup só guarda uma cópia, com o bot ligado. Atualizar desliga o bot por alguns minutos, guarda outra cópia e instala a versão nova.'
    : 'Consulte o GitHub para habilitar a instalação de um novo commit.');
  if (data.update) {
    byId('available-version').textContent = data.update.latest.slice(0, 10);
    byId('update-description').textContent = data.update.available
      ? data.update.latestSubject || 'Novo commit disponível na branch de produção.'
      : 'A instalação corresponde à branch de produção.';
  } else {
    byId('available-version').textContent = updating ? 'Instalando' : 'Não verificada';
    byId('update-description').textContent = updating ? 'Instalando a versão nova.' : 'Verifique a branch de produção no GitHub.';
  }
  const busy = { start: 'Iniciando o serviço…', stop: 'Parando o serviço…', restart: 'Reiniciando o serviço…', backup: 'Criando e verificando o backup…', 'verify-backup': 'Conferindo o último backup…', 'check-update': 'Consultando a branch de produção…', 'apply-update': 'Criando backup e instalando a atualização…', 'stock-preview': 'Lendo o PDF do estoque…', 'stock-apply': 'Atualizando o estoque…' };
  byId('control-hint').textContent = data.busy ? busy[data.busy] : data.service.canControl ? 'Comandos disponíveis para a instalação validada.' : 'Controles exigem configuração válida e permissões administrativas.';
  const backup = data.backup;
  byId('backup-date').textContent = date(backup?.createdAt);
  byId('backup-verified').textContent = date(backup?.verifiedAt);
  const verification = backup?.verification;
  badge('backup-badge', verification === 'verified' ? 'Verificado' : verification === 'failed' ? 'Falhou' : unavailable, verification === 'verified' ? 'success' : verification === 'failed' ? 'error' : 'neutral');
  const activities = byId('activities');
  activities.replaceChildren();
  if (!data.activities.length) { const empty = document.createElement('li'); empty.className = 'empty'; empty.textContent = 'Nenhuma ação nesta sessão.'; activities.append(empty); }
  for (const entry of [...data.activities].reverse()) {
    const item = document.createElement('li');
    if (!entry.success) item.className = 'failed';
    item.append(document.createTextNode(entry.message));
    const stamp = document.createElement('time'); stamp.dateTime = entry.timestamp; stamp.textContent = date(entry.timestamp); item.append(stamp); activities.append(item);
  }
  updateButtons();
}
function renderLogs() {
  const target = byId('log-output');
  const scroll = target.scrollTop;
  target.replaceChildren();
  const filtered = logs.filter(entry => level === 'ALL' || entry.level === level);
  const files = [...new Set(logs.map(entry => entry.file).filter(Boolean))];
  byId('log-source').textContent = files.length ? `Pasta logs: ${files.join(' · ')}` : 'Pasta logs: nenhum arquivo diário disponível';
  for (const entry of filtered) {
    const line = document.createElement('div'); line.className = 'log-line';
    if (entry.file) line.title = `Arquivo: logs/${entry.file}`;
    for (const [className, text] of [['log-time', logTime(entry.timestamp)], [`log-level ${entry.level}`, { INFO: 'Info', WARN: 'Aviso', ERROR: 'Erro' }[entry.level]], ['log-message', entry.message]]) {
      const part = document.createElement('span'); part.className = className; part.textContent = text; line.append(part);
    }
    target.append(line);
  }
  if (!filtered.length) { const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = 'Nenhum evento disponível para este filtro.'; target.append(empty); }
  byId('log-count').textContent = `${filtered.length} eventos`;
  target.scrollTop = byId('follow').checked ? target.scrollHeight : scroll;
}
async function confirmAction(action, expectedCommit, subject) {
  const dialog = byId('confirm-dialog');
  const updating = action === 'apply-update';
  byId('dialog-title').textContent = updating ? 'Atualizar o TireFlow?' : action === 'stop' ? 'Parar o TireFlow?' : 'Reiniciar o TireFlow?';
  byId('dialog-description').textContent = updating
    ? `Commit ${expectedCommit.slice(0, 10)}${subject ? ` — ${subject}` : ''}. O bot fica parado por alguns minutos. Com ele parado, o painel guarda uma cópia de segurança e só então instala.`
    : action === 'stop' ? 'O bot ficará indisponível até ser iniciado novamente. O painel continuará acessível.' : 'O atendimento pelo WhatsApp será interrompido durante o reinício. Aguarde a confirmação da conexão antes de retomar.';
  dialog.returnValue = '';
  return new Promise(resolve => { dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true }); dialog.showModal(); });
}
for (const button of document.querySelectorAll('[data-action]')) button.addEventListener('click', async () => {
  const action = button.dataset.action;
  if (submitting) return;
  const expectedCommit = action === 'apply-update' ? snapshot?.update?.latest : undefined;
  if (action === 'apply-update' && !expectedCommit) return;
  if (['stop', 'restart', 'apply-update'].includes(action) && !await confirmAction(action, expectedCommit, snapshot?.update?.latestSubject)) return;
  submitting = true; updateButtons();
  notice(action === 'apply-update' ? 'Atualizando. Acompanhe as etapas em Atualizações do GitHub.' : 'Operação em andamento. Aguarde o resultado.');
  if (action === 'apply-update') {
    byId('updates').scrollIntoView({ block: 'start' });
    setTimeout(() => { void refresh(); }, 1000);
  }
  try {
    if (!token) token = (await api('session')).token;
    const result = await api(action, { method: 'POST', headers: { 'content-type': 'application/json', 'x-control-token': token }, body: JSON.stringify({ confirmed: true, expectedCommit }) });
    notice(result.message, action === 'apply-update' ? (result.startFailed ? 'warning' : 'success') : '');
  } catch (error) { token = null; notice(error.message, 'error'); }
  finally { submitting = false; await refresh(); updateButtons(); }
});
for (const button of document.querySelectorAll('[data-level]')) button.addEventListener('click', () => {
  level = button.dataset.level;
  for (const other of document.querySelectorAll('[data-level]')) { const active = other === button; other.classList.toggle('active', active); other.setAttribute('aria-pressed', String(active)); }
  renderLogs();
});
for (const link of document.querySelectorAll('nav a')) link.addEventListener('click', () => {
  for (const other of document.querySelectorAll('nav a')) other.classList.toggle('selected', other === link);
});
let refreshing = false;
byId('refresh-logs').addEventListener('click', () => { void refresh(); });
async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const results = await Promise.all([api('status'), api('logs')]);
    showStatus(results[0]); logs = results[1]; renderLogs();
    byId('sync').textContent = `Atualizado às ${time(new Date())}`;
    connection(true);
  } catch {
    clearPairing();
    snapshot = null; updateButtons();
    badge('service-badge', unavailable, 'neutral'); badge('whatsapp-badge', unavailable, 'neutral');
    byId('service-description').textContent = 'A comunicação com o painel está indisponível.';
    byId('whatsapp-description').textContent = 'Sem informação atual do processo.';
    byId('uptime').textContent = unavailable;
    byId('sync').textContent = 'Painel sem resposta';
    connection(false);
    health('error', 'Painel sem resposta', 'Confira se o TireFlow Control está aberto neste computador. A página tenta de novo a cada 5 segundos.');
  } finally { refreshing = false; }
}
void refresh();
void refreshPairing();
setInterval(() => { void refreshPairing(); }, 2000);
setInterval(() => { if (pairingExpiresAt && Date.now() >= pairingExpiresAt) clearPairing('waiting'); }, 500);
setInterval(() => { if (!document.hidden) void refresh(); }, 5000);
document.addEventListener('visibilitychange', () => { clearPairing(); if (!document.hidden) { void refresh(); void refreshPairing(); } });
