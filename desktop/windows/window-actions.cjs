const { createHash, randomUUID } = require('node:crypto');

const OPERATIONS = new Set(['focus', 'minimize', 'maximize', 'restore']);
const STATUSES = new Set(['normal', 'minimized', 'maximized']);
const LIFETIME = 90_000;

function sourceHandle(sourceId) {
  if (typeof sourceId !== 'string') return null;
  const match = /^window:(-?[1-9]\d{0,19}):0$/u.exec(sourceId);
  if (!match || match[0] !== sourceId) return null;
  const handle = BigInt(match[1]);
  if (handle < -(1n << 63n) || handle >= (1n << 64n)) return null;
  return BigInt.asUintN(64, handle).toString(16);
}

function windowKey(window) {
  return [window.handle, window.pid, window.thread, window.started, window.className].join(':');
}

function readWindow(candidate, ownerPid) {
  if (!candidate || typeof candidate.handle !== 'string' || !/^[0-9a-f]{1,16}$/iu.test(candidate.handle) ||
      !Number.isSafeInteger(candidate.pid) || candidate.pid < 1 || candidate.pid === ownerPid ||
      !Number.isSafeInteger(candidate.thread) || candidate.thread < 1 ||
      typeof candidate.started !== 'string' || !/^\d{1,20}$/u.test(candidate.started) ||
      typeof candidate.title !== 'string' || !candidate.title.trim() ||
      typeof candidate.className !== 'string' || !candidate.className || candidate.className.length > 256) return null;
  return {
    handle: candidate.handle.replace(/^0+(?=[\da-f])/iu, '').toLowerCase(), pid: candidate.pid, thread: candidate.thread,
    started: candidate.started, className: candidate.className,
    title: candidate.title.trim().slice(0, 500),
    app: typeof candidate.app === 'string' ? candidate.app.slice(0, 100) : null,
    status: STATUSES.has(candidate.status) ? candidate.status : 'normal',
    hung: candidate.hung === true,
  };
}

function createWindowActions({ supported, native, ownerPid = process.pid, now = Date.now }) {
  let current = new Map();
  let previous = new Map();

  async function readCatalog() {
    const result = await native('windows-catalog', { ownerPid });
    return (Array.isArray(result?.windows) ? result.windows : []).slice(0, 160)
      .map(candidate => readWindow(candidate, ownerPid)).filter(Boolean);
  }

  async function list() {
    if (!supported) return { supported: false, windows: [] };
    const catalog = await readCatalog();
    const ids = new Map();
    const keys = new Map();
    for (const window of catalog) {
      const key = windowKey(window);
      if (keys.has(key)) continue;
      const id = previous.get(key) || randomUUID();
      keys.set(key, id);
      ids.set(id, { ...window, expiry: now() + LIFETIME });
    }
    current = ids;
    previous = keys;
    const windows = [...ids.entries()].map(([id, entry]) => ({
      id, title: entry.title, app: entry.app, status: entry.status,
    }));
    return { supported: true, windows };
  }

  async function captureWindowIdentity(sourceId) {
    const handle = supported ? sourceHandle(sourceId) : null;
    if (!handle) return null;
    try {
      const windows = (await readCatalog()).filter(window => window.handle === handle);
      if (windows.length !== 1) return null;
      const [window] = windows;
      const app = window.app?.trim();
      if (!app || /[\x00-\x1f\x7f\\/]/u.test(app)) return null;
      const identity = createHash('sha256').update(windowKey(window)).digest('hex');
      return { identity, app };
    } catch {
      return null;
    }
  }

  function resolve(id) {
    if (!supported) throw new Error('O controle individual de janelas está disponível no Windows.');
    const entry = typeof id === 'string' && current.get(id);
    if (!entry || now() > entry.expiry) throw new Error('Atualize a lista e selecione uma janela aberta.');
    return entry;
  }

  async function control(payload) {
    if (!OPERATIONS.has(payload.operation)) throw new Error('Ação de janela indisponível.');
    const { handle, pid, thread, started, className } = resolve(payload.id);
    const result = await native('windows-control', { handle, pid, thread, started, className, ownerPid, operation: payload.operation });
    if (result?.error === 'foreground') throw new Error('O Windows manteve o foco na janela atual.');
    if (result?.error === 'unavailable') throw new Error('A janela mudou ou foi fechada. Atualize a lista.');
    if (!result?.ok) throw new Error('O Windows recusou a ação nessa janela.');
    return { ok: true, id: payload.id, operation: payload.operation };
  }

  return { list, control, resolve, captureWindowIdentity };
}

module.exports = { createWindowActions };
