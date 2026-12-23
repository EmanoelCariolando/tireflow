import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { StockDecision } from './stockPlan.js';

export type Action = 'start' | 'stop' | 'restart' | 'backup' | 'check-update' | 'apply-update';
const actions: Action[] = ['start', 'stop', 'restart', 'backup', 'check-update', 'apply-update'];
export class ControlError extends Error {}

const MAX_STOCK_PDF_BYTES = 10 * 1024 * 1024;
const BODY_LIMITS: Record<string, number> = { '/api/stock-preview': MAX_STOCK_PDF_BYTES, '/api/stock-apply': 512 * 1024 };
const bodyLimit = (pathname: string) => BODY_LIMITS[pathname] ?? 1024;

export interface StockUpload { pdf: Buffer; fileName: string; countedAt: string; countedDay: string }
export interface StockApproval { fingerprint: string; decisions: StockDecision[] }

export class OperationGate {
  busy: string | null = null;
  async run<T>(name: string, operation: () => Promise<T>): Promise<T> {
    if (this.busy) throw new ControlError('Há uma operação em andamento. Aguarde o resultado.');
    this.busy = name;
    try { return await operation(); } finally { this.busy = null; }
  }
}

interface PanelDependencies {
  port: number;
  status: () => Promise<unknown>;
  logs: () => Promise<unknown>;
  action: (action: Action, expectedCommit?: string) => Promise<unknown>;
  pairing?: () => Promise<unknown>;
  stock?: { preview(upload: StockUpload): Promise<unknown>; apply(approval: StockApproval): Promise<unknown> };
  asset?: (pathname: string) => Promise<{ content: string; type: string } | null>;
}

function readStockUpload(headers: Headers, pdf: Buffer): StockUpload | null {
  const countedAt = headers.get('x-counted-at') ?? '';
  const countedDay = headers.get('x-counted-day') ?? '';
  let fileName: string;
  try { fileName = decodeURIComponent(headers.get('x-file-name') ?? ''); } catch { return null; }
  return /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(countedAt) && Number.isFinite(Date.parse(countedAt)) && /^\d{4}-\d{2}-\d{2}$/.test(countedDay) &&
    fileName.length <= 255 && pdf.subarray(0, 5).toString('latin1') === '%PDF-' ? { pdf, fileName, countedAt, countedDay } : null;
}

function readStockApproval(body: unknown): StockApproval | null {
  if (!body || typeof body !== 'object') return null;
  const { confirmed, fingerprint, decisions } = body as Record<string, unknown>;
  if (confirmed !== true || typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint) || !Array.isArray(decisions) || decisions.length > 5000) return null;
  const text = (value: unknown, limit: number) => typeof value === 'string' && value.length <= limit;
  const valid = decisions.every((item: Record<string, unknown> | null) => item && Number.isSafeInteger(item.index) && (
    item.action === 'skip' ||
    (item.action === 'set' && text(item.productId, 64) && Number.isSafeInteger(item.to)) ||
    (item.action === 'create' && text(item.reference, 40) && text(item.description, 120) && (item.stockLocation === null || text(item.stockLocation, 20)))));
  return valid ? { fingerprint, decisions: decisions as StockDecision[] } : null;
}

export function createPanelHandler(dependencies: PanelDependencies): (request: Request) => Promise<Response> {
  const origin = `http://127.0.0.1:${dependencies.port}`;
  const token = randomBytes(32).toString('hex');
  let statusPending: Promise<unknown> | null = null;
  const headers = {
    'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    'cross-origin-resource-policy': 'same-origin', 'x-frame-options': 'DENY',
  };
  const json = (value: unknown, status = 200) => Response.json(value, { status, headers });
  return async request => {
    try {
      if (request.headers.get('host') !== `127.0.0.1:${dependencies.port}` ||
        (request.headers.has('origin') && request.headers.get('origin') !== origin) ||
        ['cross-site', 'same-site'].includes(request.headers.get('sec-fetch-site') ?? '')) {
        return json({ error: 'Acesso permitido somente pela origem local do painel.' }, 403);
      }
      const url = new URL(request.url);
      if (url.origin !== origin || url.search) return json({ error: 'Endereço inválido.' }, 400);
      if (request.method === 'GET') {
        if (url.pathname === '/api/session') return json({ token });
        if (url.pathname === '/api/status') {
          if (!statusPending) statusPending = dependencies.status().finally(() => { statusPending = null; });
          return json(await statusPending);
        }
        if (url.pathname === '/api/logs') return json(await dependencies.logs());
        const asset = await dependencies.asset?.(url.pathname);
        return asset ? new Response(asset.content, { headers: { ...headers, 'content-type': asset.type } }) : json({ error: 'Não encontrado.' }, 404);
      }
      if (request.method !== 'POST') return json({ error: 'Método não permitido.' }, 405);
      const received = Buffer.from(request.headers.get('x-control-token') ?? '');
      const expected = Buffer.from(token);
      if (request.headers.get('origin') !== origin || received.length !== expected.length || !timingSafeEqual(received, expected)) {
        return json({ error: 'Recarregue o painel para autorizar a ação.' }, 403);
      }
      if (url.pathname === '/api/stock-preview' && dependencies.stock) {
        if (request.headers.get('content-type') !== 'application/pdf') return json({ error: 'Escolha um arquivo PDF.' }, 415);
        const pdf = Buffer.from(await request.arrayBuffer());
        if (pdf.length > MAX_STOCK_PDF_BYTES) return json({ error: 'O PDF passa de 10 MB.' }, 413);
        const upload = readStockUpload(request.headers, pdf);
        return upload ? json(await dependencies.stock.preview(upload)) : json({ error: 'Confira o arquivo PDF e a data e hora da contagem.' }, 400);
      }
      const isStockApply = url.pathname === '/api/stock-apply' && !!dependencies.stock;
      const action = url.pathname.slice('/api/'.length) as Action;
      const isPairing = url.pathname === '/api/pairing';
      if (!isPairing && !isStockApply && (url.pathname !== `/api/${action}` || !actions.includes(action))) return json({ error: 'Ação não permitida.' }, 404);
      if (request.headers.get('content-type') !== 'application/json') return json({ error: 'Formato inválido.' }, 415);
      const text = await request.text();
      if (Buffer.byteLength(text) > bodyLimit(url.pathname)) return json({ error: 'Requisição muito grande.' }, 413);
      let body: unknown;
      try { body = JSON.parse(text); } catch { return json({ error: 'JSON inválido.' }, 400); }
      if (isStockApply) {
        const approval = readStockApproval(body);
        return approval ? json(await dependencies.stock!.apply(approval)) : json({ error: 'Confirmação ou escolhas inválidas.' }, 400);
      }
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).some(key => key !== 'confirmed' && (action !== 'apply-update' || key !== 'expectedCommit')) ||
        ('confirmed' in body && typeof body.confirmed !== 'boolean') ||
        (['stop', 'restart', 'apply-update'].includes(action) && !('confirmed' in body && body.confirmed === true))) {
        return json({ error: 'Confirmação ou parâmetros inválidos.' }, 400);
      }
      if (isPairing) {
        if (Object.keys(body).length) return json({ error: 'Parâmetros inválidos.' }, 400);
        return json(await dependencies.pairing?.() ?? { state: 'unavailable' });
      }
      let expectedCommit: string | undefined;
      if (action === 'apply-update') {
        if (!('expectedCommit' in body) || typeof body.expectedCommit !== 'string' || !/^[a-f0-9]{40}$/.test(body.expectedCommit)) {
          return json({ error: 'Verifique a atualização antes de confirmar o commit.' }, 400);
        }
        expectedCommit = body.expectedCommit;
      }
      return json(await dependencies.action(action, expectedCommit));
    } catch (error) {
      return json({ ...(error instanceof ControlError && error.name === 'StockChangedError' ? { changed: true } : {}), error: error instanceof ControlError ? error.message : 'Operação falhou. Consulte a configuração e os registros locais com o administrador.' }, error instanceof ControlError ? 409 : 500);
    }
  };
}

export function startPanel(dependencies: PanelDependencies): Server {
  const handler = createPanelHandler(dependencies);
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000, maxHeaderSize: 8192 }, (incoming, outgoing) => {
    void (async () => {
      const chunks: Buffer[] = [];
      let size = 0;
      const limit = bodyLimit(incoming.url ?? '');
      for await (const chunk of incoming) {
        size += Buffer.byteLength(chunk);
        if (size > limit) { outgoing.writeHead(413); outgoing.end(); incoming.destroy(); return; }
        chunks.push(Buffer.from(chunk));
      }
      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(',') : value);
      const response = await handler(new Request(`http://127.0.0.1:${dependencies.port}${incoming.url ?? '/'}`, {
        method: incoming.method, headers,
        ...(['GET', 'HEAD'].includes(incoming.method ?? 'GET') ? {} : { body: new Uint8Array(Buffer.concat(chunks)) }),
      }));
      outgoing.writeHead(response.status, Object.fromEntries(response.headers.entries()));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    })().catch(() => { outgoing.writeHead(400); outgoing.end(); });
  });
  server.maxHeadersCount = 40;
  server.listen({ host: '127.0.0.1', port: dependencies.port, exclusive: true });
  return server;
}
