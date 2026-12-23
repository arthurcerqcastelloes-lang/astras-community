const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { validateTaskSteps } = require('./tasks.cjs');

const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_TEMPLATES = 12;
const VERSION = /^(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})$/;
const PACKAGE_ID = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/;
const TEMPLATE_ID = /^[a-z][a-z0-9-]*$/;

function onlyProperties(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((key) => !keys.includes(key))) {
    throw new Error(`${label} contém campos inválidos.`);
  }
}

function text(value, maximum, label) {
  if (typeof value !== 'string' || value.length > maximum || /[\u0000-\u001f\u007f\p{Cf}]/u.test(value) || !value.trim()) {
    throw new Error(`${label} deve ter entre 1 e ${maximum} caracteres em uma linha.`);
  }
  return value.trim();
}

function identifier(value, pattern, label) {
  if (typeof value !== 'string' || value.length > 90 || !pattern.test(value)) throw new Error(`${label} inválido.`);
  return value;
}

function validateManifest(input, availableActions) {
  onlyProperties(input, ['manifestVersion', 'id', 'name', 'version', 'description', 'permissions', 'routines'], 'O manifesto');
  if (input.manifestVersion !== 1) throw new Error('Use manifestVersion igual a 1.');
  const id = identifier(input.id, PACKAGE_ID, 'Identificador da extensão');
  const version = identifier(input.version, VERSION, 'Número de versão');
  const name = text(input.name, 80, 'Nome da extensão');
  const description = text(input.description, 600, 'Descrição da extensão');
  if (!Array.isArray(input.routines) || !input.routines.length || input.routines.length > MAX_TEMPLATES) {
    throw new Error(`Inclua de 1 a ${MAX_TEMPLATES} modelos de rotina no manifesto.`);
  }

  const used = new Set();
  const routineIds = new Set();
  const routines = input.routines.map((routine) => {
    onlyProperties(routine, ['id', 'name', 'steps'], 'O modelo de rotina');
    const routineId = identifier(routine.id, TEMPLATE_ID, 'Identificador do modelo de rotina');
    if (routineIds.has(routineId)) throw new Error(`Modelo de rotina duplicado: ${routineId}.`);
    routineIds.add(routineId);
    const routineName = text(routine.name, 100, 'Nome da rotina');
    if (Array.isArray(routine.steps)) {
      for (const step of routine.steps) {
        onlyProperties(step, ['action', 'payload', 'fallback'], 'A ação');
        if (step.fallback != null) onlyProperties(step.fallback, ['action', 'payload'], 'A ação alternativa');
      }
    }
    const steps = validateTaskSteps(routine.steps);
    for (const step of steps) {
      used.add(step.action);
      if (step.fallback) used.add(step.fallback.action);
    }
    return { id: routineId, name: routineName, steps };
  });

  const known = new Set(availableActions.map((action) => action.id));
  if (!Array.isArray(input.permissions) || input.permissions.length !== used.size
      || new Set(input.permissions).size !== used.size
      || input.permissions.some((permission) => !known.has(permission) || !used.has(permission))) {
    throw new Error('Declare em permissions exatamente as ações usadas pelos modelos, incluindo ações alternativas.');
  }
  return { manifestVersion: 1, id, name, version, description, permissions: [...used].sort(), routines };
}

async function readManifest(filename, availableActions) {
  if (typeof filename !== 'string' || !path.isAbsolute(filename) || path.extname(filename).toLowerCase() !== '.json') {
    throw new Error('Escolha um arquivo de manifesto JSON.');
  }
  const handle = await fs.promises.open(filename, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_MANIFEST_BYTES) throw new Error('O manifesto deve ser um arquivo JSON de até 64 KiB.');
    const buffer = Buffer.alloc(MAX_MANIFEST_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > MAX_MANIFEST_BYTES) throw new Error('O manifesto deve ter até 64 KiB.');
    let input;
    try {
      input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, length)));
    } catch {
      throw new Error('O manifesto deve conter JSON válido em UTF-8.');
    }
    return validateManifest(input, availableActions);
  } finally {
    await handle.close();
  }
}

function versionIsNewer(next, previous) {
  const nextParts = next.split('.').map(Number);
  const previousParts = previous.split('.').map(Number);
  for (let index = 0; index < nextParts.length; index += 1) {
    if (nextParts[index] !== previousParts[index]) return nextParts[index] > previousParts[index];
  }
  return false;
}

function portableManifest(saved) {
  const { manifestVersion, id, name, version, description, permissions, routines } = saved;
  return {
    manifestVersion, id, name, version, description, permissions,
    routines: routines.map((routine) => ({
      id: routine.id,
      name: routine.name,
      steps: routine.steps.map(({ action, payload, fallback }) => {
        const step = { action, payload };
        if (fallback) step.fallback = { action: fallback.action, payload: fallback.payload };
        return step;
      }),
    })),
  };
}

function createExtensions({ dataDir, tasks, pickManifest, confirm, onUpdate = () => {} }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const filename = path.join(dataDir, 'extensions.json');
  const staging = path.join(dataDir, `extensions-${randomUUID()}.tmp`);
  const availableActions = tasks.invoke('tasks:list').actions;
  let installed = [];
  try {
    const saved = JSON.parse(fs.readFileSync(filename, 'utf8'));
    if (saved?.version !== 1 || !Array.isArray(saved.extensions)) throw new Error('Formato inválido.');
    installed = saved.extensions.map((item) => ({
      ...validateManifest(portableManifest(item), availableActions),
      enabled: item.enabled === true,
      installedAt: item.installedAt,
      updatedAt: item.updatedAt,
      history: Array.isArray(item.history) ? item.history : [],
    }));
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('As extensões salvas não puderam ser lidas. O arquivo de origem foi preservado.', { cause: error });
  }

  let busy = false;
  const snapshot = () => structuredClone({ extensions: installed, availableActions, manifestVersion: 1 });
  function save(next) {
    fs.writeFileSync(staging, JSON.stringify({ version: 1, extensions: next }, null, 2), { mode: 0o600, flush: true });
    fs.renameSync(staging, filename);
    installed = next;
    onUpdate(snapshot());
    return snapshot();
  }

  function requireExtension(id) {
    const extension = installed.find((entry) => entry.id === id);
    if (!extension) throw new Error('Extensão não encontrada.');
    return extension;
  }

  async function install() {
    const selected = await pickManifest();
    if (!selected) return { ...snapshot(), canceled: true };
    const manifest = await readManifest(selected, availableActions);
    const current = installed.find((entry) => entry.id === manifest.id);
    if (current && !versionIsNewer(manifest.version, current.version)) throw new Error('Escolha uma versão superior à versão instalada.');
    const action = current ? 'Atualizar' : 'Instalar';
    const permissionLabels = manifest.permissions.map((id) => {
      const permission = availableActions.find((entry) => entry.id === id);
      const rule = permission.approval === 'always' ? ' (confirmação por execução)' : '';
      return `• ${permission.label} [${id}]${rule}`;
    });
    const approved = await confirm({
      title: `${action} extensão`,
      message: `${manifest.name} ${manifest.version}`,
      detail: [
        manifest.description,
        current ? `Versão instalada ${current.version}.` : `Identificador ${manifest.id}.`,
        `Ações declaradas\n${permissionLabels.join('\n')}`,
        'A extensão ficará desativada após a instalação. Cada modelo pode ser copiado para uma rotina manual.',
      ].join('\n\n'),
      button: action,
    });
    if (approved !== true) return { ...snapshot(), canceled: true };
    const at = new Date().toISOString();
    const extension = {
      ...manifest, enabled: false, installedAt: current?.installedAt ?? at, updatedAt: at,
      history: [...(current?.history ?? []), { version: manifest.version, at, event: current ? 'update' : 'install' }],
    };
    return save([extension, ...installed.filter((entry) => entry.id !== extension.id)]);
  }

  async function uninstall(id) {
    const extension = requireExtension(id);
    const approved = await confirm({
      title: 'Desinstalar extensão', message: `${extension.name} ${extension.version}`,
      detail: 'A extensão será removida. Rotinas que você já salvou a partir dos modelos continuarão disponíveis.',
      button: 'Desinstalar',
    });
    if (approved !== true) return { ...snapshot(), canceled: true };
    return save(installed.filter((entry) => entry !== extension));
  }

  function setEnabled({ id, enabled }) {
    if (typeof enabled !== 'boolean') throw new Error('Informe se a extensão deve ficar ativa.');
    const extension = requireExtension(id);
    if (extension.enabled === enabled) return snapshot();
    return save(installed.map((item) => item === extension ? { ...item, enabled, updatedAt: new Date().toISOString() } : item));
  }

  function addRoutine({ id, routineId }) {
    const extension = requireExtension(id);
    if (!extension.enabled) throw new Error('Ative a extensão para copiar um modelo.');
    const routine = extension.routines.find((entry) => entry.id === routineId);
    if (!routine) throw new Error('Modelo de rotina não encontrado.');
    const added = tasks.invoke('routine:save', {
      name: routine.name,
      steps: routine.steps,
      enabled: false,
      trigger: { type: 'manual' },
    });
    return { ...snapshot(), routineId: added.routines[0].id };
  }

  return {
    async invoke(action, payload = {}) {
      if (action === 'extensions:list') return snapshot();
      if (busy) throw new Error('Aguarde a operação de extensão em andamento.');
      busy = true;
      try {
        switch (action) {
          case 'extensions:install': return await install();
          case 'extensions:uninstall': return await uninstall(payload.id);
          case 'extensions:setEnabled': return setEnabled(payload);
          case 'extensions:addRoutine': return addRoutine(payload);
          default: throw new Error('Ação de extensão desconhecida.');
        }
      } finally {
        busy = false;
      }
    },
  };
}

module.exports = { createExtensions };
