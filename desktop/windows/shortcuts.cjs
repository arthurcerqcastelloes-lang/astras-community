const path = require('node:path').win32;
const { randomUUID } = require('node:crypto');

const SOURCES = new Set(['desktop', 'public-desktop', 'start-menu', 'common-start-menu']);
const CONTROL = /[\x00-\x1f\x7f]/u;
const COMMAND_TOOLS = new Set([
  'bash', 'cmd', 'cscript', 'explorer', 'mshta', 'msiexec', 'node', 'powershell', 'powershell_ise',
  'pwsh', 'py', 'python', 'pythonw', 'regsvr32', 'rundll32', 'schtasks', 'wscript', 'wsl',
  'wt', 'windowsterminal',
]);
const CACHE = 60_000;
const MAX_RESULTS = 512;

function safePath(filename, extension) {
  return typeof filename === 'string' && filename.length <= 1024 &&
    /^[a-z]:\\[^<>:"|?*]+$/iu.test(filename) && !CONTROL.test(filename) &&
    path.normalize(filename) === filename && path.extname(filename).toLowerCase() === extension;
}

function safeTarget(filename) {
  return safePath(filename, '.exe') &&
    !COMMAND_TOOLS.has(path.basename(filename, path.extname(filename)).toLowerCase());
}

function publicShortcut(item) {
  return { id: item.id, name: item.name, source: item.source, target: item.target };
}

function createShortcuts({ supported, native, launch, now = Date.now }) {
  let cache;
  let scanning;

  async function readCatalog() {
    const results = await native('shortcuts-catalog');
    const previous = cache?.byPath || new Map();
    const byId = new Map();
    const byPath = new Map();
    for (const entry of (Array.isArray(results?.shortcuts) ? results.shortcuts : []).slice(0, MAX_RESULTS)) {
      if (!entry || !SOURCES.has(entry.source) || !safePath(entry.shortcut, '.lnk') || !safeTarget(entry.target) ||
          typeof entry.name !== 'string' || !entry.name.trim() || entry.name.length > 120 || CONTROL.test(entry.name)) continue;
      const key = entry.source + ':' + entry.shortcut.toLowerCase();
      if (byPath.has(key)) continue;
      const old = previous.get(key);
      const id = old?.target.toLowerCase() === entry.target.toLowerCase() ? old.id : randomUUID();
      const item = { id, name: entry.name, source: entry.source, shortcut: entry.shortcut, target: entry.target };
      byId.set(id, item);
      byPath.set(key, item);
    }
    const shortcuts = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR') ||
      a.source.localeCompare(b.source)).map(publicShortcut);
    cache = { byId, byPath, shortcuts, scannedAt: now() };
    return cache;
  }

  async function list(payload) {
    if (!supported) return { supported: false, shortcuts: [] };
    if (!scanning && (payload.refresh === true || !cache || now() - cache.scannedAt > CACHE)) {
      scanning = readCatalog().finally(() => { scanning = null; });
    }
    const snapshot = scanning ? await scanning : cache;
    return { supported: true, shortcuts: snapshot.shortcuts, scannedAt: new Date(snapshot.scannedAt).toISOString() };
  }

  function selected(id) {
    if (!supported) throw new Error('O catálogo de atalhos usa o Menu Iniciar e as áreas de trabalho do Windows.');
    const item = typeof id === 'string' && cache?.byId.get(id);
    if (!item) throw new Error('Atualize o catálogo e selecione um atalho encontrado pelo A.S.T.R.A.S.');
    return item;
  }

  function describe(id) {
    return publicShortcut(selected(id));
  }

  async function open(id) {
    const item = selected(id);
    const fresh = await native('shortcuts-verify', { source: item.source, shortcut: item.shortcut });
    if (!safeTarget(fresh?.target) || fresh.target.toLowerCase() !== item.target.toLowerCase() ||
        typeof fresh.shortcut !== 'string' || fresh.shortcut.toLowerCase() !== item.shortcut.toLowerCase()) {
      throw new Error('O atalho mudou ou deixou de apontar para um aplicativo local elegível. Atualize o catálogo.');
    }
    await launch(item.target);
    return { ok: true, id: item.id, name: item.name };
  }

  return { list, open, describe };
}

module.exports = { createShortcuts };
