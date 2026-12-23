const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const modes = new Set(['manual', 'smart', 'autonomous']);
const defaults = Object.freeze({
  'system:read': true, 'apps:open': true, 'windows:control': true, 'audio:control': true,
  'games:open': true, 'files:read': false, 'files:write': false, 'programs:read': false,
  'programs:control': false, 'vision:structure': false, 'power:change': true,
  notifications: true, 'services:open': true,
});
const requiredForAction = {
  inspectSystem: 'system:read', readVolume: 'system:read', listOpenWindows: 'programs:read',
  openApp: 'apps:open', arrangeWindows: 'windows:control', setVolume: 'audio:control',
  launchGame: 'games:open', openService: 'services:open', notify: 'notifications',
  setPowerProfile: 'power:change', listFolder: 'files:read', findFiles: 'files:read',
  createFolder: 'files:write',
};
const smartEffects = new Set(['openApp', 'arrangeWindows', 'setVolume', 'notify']);
const alwaysConfirm = new Set(['setPowerProfile']);

function relativeIn(folder, target) {
  const rel = path.relative(folder, target);
  return !rel || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
}

function createPermissions({ dataDir, protectedPaths = [], onUpdate = () => {} }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const filename = path.join(dataDir, 'computer-permissions.json');
  const protectedRoots = [dataDir, ...protectedPaths].filter(Boolean)
    .map(location => { try { return fs.realpathSync(location); } catch { return path.resolve(location); } });
  let state = { mode: 'manual', capabilities: { ...defaults }, folders: [], emergency: false };
  let saveInitialState = false;
  let stopSignal = new AbortController();

  try {
    const previous = JSON.parse(fs.readFileSync(filename, 'utf8'));
    state = {
      mode: modes.has(previous.mode) ? previous.mode : 'manual',
      capabilities: Object.fromEntries(Object.entries(defaults).map(([id, value]) => [
        id, typeof previous.capabilities?.[id] === 'boolean' ? previous.capabilities[id] : value,
      ])),
      folders: Array.isArray(previous.folders) ? previous.folders.filter(item =>
        item && typeof item.id === 'string' && typeof item.path === 'string'
        && typeof item.device === 'string' && typeof item.inode === 'string'
        && ['read', 'write'].includes(item.access)).slice(0, 80) : [],
      emergency: previous.emergency === true,
    };
  } catch (err) {
    if (err.code === 'ENOENT') {
      saveInitialState = true;
      try {
        const legacy = JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8'));
        if (legacy.version === 1 && legacy.routines?.some(routine => routine?.enabled === true)) state.mode = 'smart';
        state.emergency = legacy.emergencyStopped === true;
      } catch {
        // A new installation starts in manual mode.
      }
    } else {
      console.error('Permissões do computador indisponíveis:', err.message);
      state.emergency = true;
    }
  }
  if (state.emergency) stopSignal.abort();

  function snapshot() {
    return { mode: state.mode, capabilities: { ...state.capabilities }, emergency: state.emergency || stopSignal.signal.aborted,
      folders: state.folders.map(({ id, path, label, access }) => ({ id, path, label, access })) };
  }

  function store(next) {
    const temp = filename + '.' + randomUUID() + '.tmp';
    try {
      fs.writeFileSync(temp, JSON.stringify(next, null, 2), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temp, filename);
    } finally {
      fs.rmSync(temp, { force: true });
    }
    state = next;
    onUpdate(snapshot());
    return snapshot();
  }

  function assertActive() {
    if (state.emergency || stopSignal.signal.aborted) {
      throw new Error('O controle está interrompido. Reative as ações em Permissões.');
    }
  }

  function inspectFolder(value) {
    if (typeof value !== 'string' || !path.isAbsolute(value) || value.startsWith('\\\\')) {
      throw new Error('Escolha uma pasta local no seletor do sistema.');
    }
    const real = fs.realpathSync(value);
    if (path.relative(path.resolve(value), real) !== '' || real === path.parse(real).root
      || protectedRoots.some(root => relativeIn(root, real) || relativeIn(real, root))) {
      throw new Error('Escolha uma pasta pessoal específica, como Documentos ou Downloads.');
    }
    const stat = fs.lstatSync(real, { bigint: true });
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Escolha uma pasta regular.');
    return { path: real, label: path.basename(real), device: String(stat.dev), inode: String(stat.ino) };
  }

  function getScope(id, { write = false } = {}) {
    if (write) assertActive();
    const folder = state.folders.find(item => item.id === id);
    if (!folder) throw new Error('A pasta não está autorizada ou a permissão foi revogada.');
    if (write && folder.access !== 'write') throw new Error('Esta pasta só permite leitura.');
    let actual;
    try { actual = inspectFolder(folder.path); }
    catch { throw new Error('A pasta autorizada não está disponível. Confira a permissão.'); }
    if (actual.device !== folder.device || actual.inode !== folder.inode) {
      throw new Error('A pasta mudou. Remova a permissão e selecione-a novamente.');
    }
    return { id: folder.id, path: actual.path, label: folder.label, access: folder.access };
  }

  function requireCapability(id) {
    if (state.capabilities[id] !== true) throw new Error('Habilite a permissão correspondente na central de permissões.');
  }

  function authorize(action, payload, context = {}) {
    if (state.emergency || stopSignal.signal.aborted) return { decision: 'deny', reason: 'O controle está interrompido.' };
    if (action === 'wait') return 'allow';
    const capability = requiredForAction[action];
    if (!capability || state.capabilities[capability] !== true) {
      return { decision: 'deny', reason: 'A ferramenta está desabilitada na central de permissões.' };
    }
    if (['listFolder', 'findFiles', 'createFolder'].includes(action)) {
      try { getScope(payload.folder, { write: action === 'createFolder' }); }
      catch (err) { return { decision: 'deny', reason: err.message }; }
    }
    if (alwaysConfirm.has(action)) return 'confirm';
    if (context.effect === 'read' || ['readVolume', 'inspectSystem', 'listFolder', 'findFiles', 'listOpenWindows'].includes(action)) return 'allow';
    if (state.mode === 'manual') return 'confirm';
    if (state.mode === 'smart' && context.kind !== 'routine' && !smartEffects.has(action)) return 'confirm';
    return 'allow';
  }

  if (saveInitialState) store(state);

  return {
    snapshot, assertActive, authorize, requireCapability, inspectFolder, getScope, signal: () => stopSignal.signal,
    listFolders() {
      if (!state.capabilities['files:read'] && !state.capabilities['files:write']) return [];
      return state.folders.map(({ id, label }) => ({ id, label }));
    },
    setMode(mode) {
      if (!modes.has(mode)) throw new Error('Modo de autonomia inválido.');
      return store({ ...state, mode });
    },
    setCapability(id, enabled) {
      if (!Object.hasOwn(defaults, id) || typeof enabled !== 'boolean') throw new Error('Permissão desconhecida.');
      return store({ ...state, capabilities: { ...state.capabilities, [id]: enabled } });
    },
    addFolder(value, access, expected) {
      if (!['read', 'write'].includes(access)) throw new Error('Escolha leitura ou leitura e escrita.');
      const folder = inspectFolder(value);
      if (expected && (expected.device !== folder.device || expected.inode !== folder.inode)) {
        throw new Error('A pasta mudou durante a confirmação. Selecione-a novamente.');
      }
      const previous = state.folders.find(item => path.relative(item.path, folder.path) === '');
      if (!previous && state.folders.length >= 80) throw new Error('O limite de pastas autorizadas foi atingido.');
      const next = { ...folder, id: previous?.id ?? randomUUID(), access };
      return store({ ...state, folders: [...state.folders.filter(item => item.id !== next.id), next] });
    },
    removeFolder(id) {
      return store({ ...state, folders: state.folders.filter(item => item.id !== id) });
    },
    stop() {
      stopSignal.abort();
      return store({ ...state, emergency: true });
    },
    rearm() {
      if (!state.emergency && !stopSignal.signal.aborted) return snapshot();
      stopSignal = new AbortController();
      try { return store({ ...state, emergency: false }); }
      catch (err) { stopSignal.abort(); throw err; }
    },
  };
}

module.exports = { createPermissions };
