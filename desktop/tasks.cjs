const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { validName } = require('./windows/files.cjs');

const options = (entries) => entries.map(([value, label]) => ({ value, label }));
const apps = options([
  ['explorer', 'Explorador de Arquivos'], ['settings', 'Configurações do Windows'],
  ['notepad', 'Bloco de Notas'], ['calculator', 'Calculadora'], ['taskmanager', 'Gerenciador de Tarefas'],
  ['steam', 'Steam'], ['xbox', 'Xbox'], ['epic', 'Epic Games'], ['gog', 'GOG Galaxy'],
  ['ubisoft', 'Ubisoft Connect'], ['battle-net', 'Battle.net'], ['ea', 'EA App'],
]);
const services = options([
  ['youtube', 'YouTube'], ['spotify', 'Spotify'], ['whatsapp', 'WhatsApp'],
  ['instagram', 'Instagram'], ['tiktok', 'TikTok'], ['telegram', 'Telegram'],
  ['discord', 'Discord'], ['gmail', 'Gmail'], ['outlook', 'Outlook'], ['github', 'GitHub'],
]);
const profiles = options([
  ['balanced', 'Equilibrado'], ['performance', 'Alto desempenho'], ['saver', 'Economia de energia'],
]);
const arrangements = options([
  ['cascade', 'Cascata'], ['vertical', 'Lado a lado'], ['horizontal', 'Empilhadas'],
  ['showDesktop', 'Alternar exibição da área de trabalho'],
]);
const field = (key, label, type, constraints) => ({ key, label, type, ...constraints });
const folderField = { ...field('folder', 'Pasta autorizada', 'select', { options: [] }), scope: true };
const ACTIONS = [
  { id: 'openApp', label: 'Abrir aplicativo', description: 'Abre um aplicativo conhecido no Windows.', approval: 'goals', fields: [field('id', 'Aplicativo', 'select', { options: apps })] },
  { id: 'openService', label: 'Abrir serviço', description: 'Abre um serviço conhecido no navegador padrão.', approval: 'goals', fields: [field('id', 'Serviço', 'select', { options: services })] },
  { id: 'launchGame', label: 'Iniciar jogo', description: 'Inicia um jogo cadastrado na biblioteca pelo identificador.', approval: 'goals', fields: [field('id', 'Identificador do jogo', 'text', { maxLength: 160 })] },
  { id: 'arrangeWindows', label: 'Organizar janelas', description: 'Aplica um dos layouts do Windows ou alterna a exibição da área de trabalho.', approval: 'goals', fields: [field('mode', 'Layout', 'select', { options: arrangements })] },
  { id: 'readVolume', label: 'Consultar volume', description: 'Lê o volume principal e consulta se a saída está silenciada.', approval: 'never', fields: [] },
  { id: 'setVolume', label: 'Ajustar volume', description: 'Define o volume principal do Windows em porcentagem.', approval: 'goals', fields: [field('value', 'Volume (%)', 'number', { min: 0, max: 100 })] },
  { id: 'setPowerProfile', label: 'Alterar perfil de energia', description: 'Troca o perfil de energia do Windows mediante confirmação.', approval: 'always', fields: [field('profile', 'Perfil', 'select', { options: profiles })] },
  { id: 'notify', label: 'Mostrar notificação', description: 'Exibe uma notificação no computador.', approval: 'goals', fields: [field('title', 'Título', 'text', { maxLength: 80 }), field('message', 'Mensagem', 'text', { maxLength: 220 })] },
  { id: 'inspectSystem', label: 'Consultar desempenho', description: 'Lê as métricas locais de desempenho do computador.', approval: 'never', fields: [] },
  { id: 'listOpenWindows', label: 'Consultar janelas abertas', description: 'Consulta a quantidade e o estado das janelas abertas no Windows.', approval: 'never', fields: [] },
  { id: 'listFolder', label: 'Listar pasta autorizada', description: 'Lista nomes na raiz da pasta escolhida.', approval: 'never', fields: [folderField] },
  { id: 'findFiles', label: 'Buscar arquivos', description: 'Procura nomes de arquivos em uma pasta autorizada.', approval: 'never', fields: [folderField, field('query', 'Termo de busca', 'text', { maxLength: 128 })] },
  { id: 'createFolder', label: 'Criar pasta', description: 'Cria uma única subpasta na raiz da pasta autorizada.', approval: 'goals', fields: [folderField, field('name', 'Nome da nova pasta', 'text', { maxLength: 180 })] },
  { id: 'wait', label: 'Aguardar', description: 'Espera antes da próxima ação.', approval: 'never', fields: [field('seconds', 'Segundos', 'number', { min: 1, max: 60 })] },
].map((action) => ({ ...action, effect: action.id === 'wait' ? 'wait' : action.approval === 'never' ? 'read' : 'change' }));
const KNOWN_ACTIONS = new Map(ACTIONS.map((action) => [action.id, action]));
const FINISHED = new Set(['completed', 'failed', 'canceled']);
const UNFINISHED = new Set(['planning', 'queued', 'running', 'paused', 'waiting_approval']);
const MAX_STEPS = 16;
const MAX_HISTORY = 120;
const SCOPE_ID = /^[a-z0-9][a-z0-9_-]{0,89}$/i;

function cleanText(value, maximum, label) {
  if (typeof value !== 'string' || value.length > maximum || /[\u0000-\u001f\u007f]/.test(value) || !value.trim()) {
    throw new Error(`${label} deve ter entre 1 e ${maximum} caracteres em uma linha.`);
  }
  return value.trim();
}

function cleanGoal(value) {
  if (typeof value !== 'string' || value.length > 2_000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value) || !value.trim()) {
    throw new Error('O objetivo deve ter entre 1 e 2.000 caracteres.');
  }
  return value.replace(/\r\n?/g, '\n').trim();
}

function cleanAction(entry) {
  const descriptor = KNOWN_ACTIONS.get(entry?.action);
  if (!descriptor) throw new Error(`A ação ${String(entry?.action || '').slice(0, 80)} não está disponível para automação.`);
  const input = entry.payload ?? {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Parâmetros da ação inválidos.');
  if (Object.keys(input).some((key) => !descriptor.fields.some((definition) => definition.key === key))) {
    throw new Error(`A ação ${descriptor.label} recebeu parâmetros desconhecidos.`);
  }
  const payload = {};
  for (const definition of descriptor.fields) {
    const value = input[definition.key];
    if (definition.scope) {
      if (typeof value !== 'string' || !SCOPE_ID.test(value)) throw new Error('Selecione uma pasta autorizada.');
      payload[definition.key] = value;
    } else if (definition.type === 'number') {
      if (!Number.isInteger(value) || value < definition.min || value > definition.max) {
        throw new Error(`${definition.label} deve ser um inteiro entre ${definition.min} e ${definition.max}.`);
      }
      payload[definition.key] = value;
    } else if (definition.type === 'select') {
      if (!definition.options.some((option) => option.value === value)) throw new Error(`${definition.label} inválido.`);
      payload[definition.key] = value;
    } else {
      payload[definition.key] = cleanText(value, definition.maxLength, definition.label);
    }
  }
  if (descriptor.id === 'createFolder') validName(payload.name);
  return { action: descriptor.id, payload, label: descriptor.label };
}

function cleanSteps(steps) {
  if (!Array.isArray(steps) || !steps.length || steps.length > MAX_STEPS) {
    throw new Error(`Informe de 1 a ${MAX_STEPS} ações para a tarefa.`);
  }
  return steps.map((entry) => {
    const action = cleanAction(entry);
    if (entry.fallback != null) action.fallback = cleanAction(entry.fallback);
    return action;
  });
}

function makeSteps(steps) {
  return steps.map((step) => ({ id: randomUUID(), ...step, status: 'queued', variant: 'primary', attempts: [] }));
}

function normalizeVoice(text) {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function cleanTrigger(trigger = { type: 'manual' }) {
  switch (trigger?.type) {
    case 'manual': return { type: 'manual' };
    case 'daily': {
      if (typeof trigger.time !== 'string' || !/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(trigger.time)) throw new Error('Informe um horário no formato HH:MM.');
      return { type: 'daily', time: trigger.time };
    }
    case 'voice': {
      const phrase = cleanText(trigger.phrase, 100, 'Comando de voz');
      if (!normalizeVoice(phrase)) throw new Error('Use letras ou números no comando de voz.');
      return { type: 'voice', phrase };
    }
    case 'shortcut': {
      const shortcut = cleanText(trigger.shortcut, 65, 'Atalho');
      if (!/^(?:(?:CommandOrControl|CmdOrCtrl|Ctrl|Control|Alt|Shift|Super|Meta)\+){1,4}(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4]))$/i.test(shortcut)) {
        throw new Error('Use um atalho com modificador, como Ctrl+Shift+F9.');
      }
      return { type: 'shortcut', shortcut };
    }
    default: throw new Error('Gatilho de rotina inválido.');
  }
}

function normalizedShortcut(value) {
  const aliases = { ctrl: 'control', cmdorctrl: 'control', commandorcontrol: 'control', meta: 'super' };
  return value.toLowerCase().split('+').map((part) => aliases[part] || part).sort().join('+');
}

function triggerKey(trigger) {
  if (trigger.type === 'voice') return normalizeVoice(trigger.phrase);
  if (trigger.type === 'shortcut') return normalizedShortcut(trigger.shortcut);
  return null;
}

function cleanDays(days) {
  if (days == null) return [0, 1, 2, 3, 4, 5, 6];
  if (!Array.isArray(days) || !days.length || days.some((value) => !Number.isInteger(value) || value < 0 || value > 6)) {
    throw new Error('Selecione pelo menos um dia da semana válido.');
  }
  return [...new Set(days)].sort();
}

function outText(error) {
  return String(error?.message || 'A operação falhou.').replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 300);
}

function safeResult(value) {
  if (value == null) return undefined;
  try {
    const serialized = JSON.stringify(value);
    if (serialized && serialized.length <= 8_000) return JSON.parse(serialized);
  } catch {
    return undefined;
  }
  return typeof value === 'string' ? value.slice(0, 800) : undefined;
}

function isoNow() {
  return new Date().toISOString();
}

function currentAction(step) {
  return step.variant === 'fallback' ? step.fallback : step;
}

function policyError(message, code = 'PERMISSION_DENIED') {
  return Object.assign(new Error(message), { code });
}

function verifyResult(action, value) {
  if (value === false || value?.ok === false) throw new Error('O sistema não confirmou a ação.');
  if (action === 'readVolume' && (!Number.isInteger(value?.value) || value.value < 0 || value.value > 100
      || typeof value.muted !== 'boolean')) {
    throw new Error('O sistema não retornou um volume válido.');
  }
  if (action === 'createFolder' && value?.created !== true) {
    throw new Error('A criação da pasta não foi verificada.');
  }
  if (['listFolder', 'findFiles', 'listOpenWindows'].includes(action)) {
    const count = value?.total ?? value?.count;
    if ((!Number.isInteger(count) || count < 0) && !Array.isArray(value?.entries)) {
      throw new Error('A consulta não retornou um resultado verificável.');
    }
  }
  return value;
}

function createTasks({ dataDir, runAction, plan, authorize, listFolders = () => [], onUpdate = () => {} }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const storage = path.join(dataDir, 'tasks.json');
  const staging = path.join(dataDir, `tasks-${randomUUID()}.tmp`);
  let data = { version: 1, emergencyStopped: false, tasks: [], routines: [] };
  try {
    const saved = JSON.parse(fs.readFileSync(storage, 'utf8'));
    if (saved?.version !== 1 || !Array.isArray(saved.tasks) || !Array.isArray(saved.routines)
        || saved.tasks.some((task) => !task?.id || !Array.isArray(task.steps) || !Number.isInteger(task.nextIndex))
        || saved.routines.some((routine) => !routine?.id || !routine.trigger || !Array.isArray(routine.steps) || !Array.isArray(routine.days))) {
      throw new Error('Formato inválido.');
    }
    data = saved;
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('O histórico de tarefas salvo não pôde ser lido. O arquivo de origem foi preservado.', { cause: error });
  }

  let stopped = false;
  let processing = false;
  let active = null;
  let publishedRoutines = true;

  function grantedFolders() {
    const folders = listFolders();
    if (!Array.isArray(folders)) return [];
    return folders.filter((folder) => typeof folder?.id === 'string' && SCOPE_ID.test(folder.id)
      && typeof folder.label === 'string' && folder.label.trim())
      .map(({ id, label }) => ({ id, label: label.slice(0, 100) }));
  }

  function decisionFor(descriptor, payload, context) {
    if (!authorize) {
      return descriptor.approval === 'always' || (descriptor.approval === 'goals' && context.kind === 'goal')
        ? { decision: 'confirm' } : { decision: 'allow' };
    }
    try {
      const policy = authorize(descriptor.id, { ...payload }, { ...context, effect: descriptor.effect });
      const result = typeof policy === 'string' ? { decision: policy } : policy;
      if (['allow', 'confirm', 'deny'].includes(result?.decision)) return result;
    } catch (error) {
      return { decision: 'deny', reason: outText(error) };
    }
    return { decision: 'deny', reason: 'A política de permissões não autorizou esta ação.' };
  }

  function catalog(forPlan = false) {
    const folders = grantedFolders();
    const context = { kind: 'goal', stage: 'catalog', approved: false };
    const available = [];
    for (const action of ACTIONS) {
      const scoped = action.fields.some((param) => param.scope);
      if (scoped) {
        const choices = folders
          .filter((folder) => decisionFor(action, { folder: folder.id }, context).decision !== 'deny')
          .map(({ id, label }) => ({ value: id, label }));
        if (forPlan && !choices.length) continue;
        available.push({
          ...action,
          fields: action.fields.map((param) => param.scope ? { ...param, options: choices } : param),
        });
      } else {
        if (forPlan && decisionFor(action, {}, context).decision === 'deny') continue;
        available.push(action);
      }
    }
    return available;
  }

  const snapshot = () => structuredClone({
    tasks: data.tasks,
    routines: data.routines,
    actions: catalog(),
    emergencyStopped: data.emergencyStopped === true,
  });
  function commit(emit = true) {
    fs.writeFileSync(staging, JSON.stringify(data, null, 2), { mode: 0o600, flush: true });
    fs.renameSync(staging, storage);
    const routinesChanged = publishedRoutines;
    publishedRoutines = false;
    if (emit) onUpdate(snapshot(), { routinesChanged });
  }

  function update(task) {
    task.updatedAt = isoNow();
    commit();
  }

  function finish(task, status, error) {
    task.status = status;
    if (error) task.error = error;
    else delete task.error;
    const old = data.tasks.filter((entry) => FINISHED.has(entry.status)).slice(MAX_HISTORY);
    if (old.length) {
      const pruned = new Set(old.map((entry) => entry.id));
      data.tasks = data.tasks.filter((entry) => !pruned.has(entry.id));
    }
    update(task);
  }

  let recovered = false;
  for (const task of data.tasks) {
    if (!['planning', 'queued', 'running', 'waiting_approval'].includes(task.status)) continue;
    const step = task.steps[task.nextIndex];
    if (step) delete step.approved;
    if (step?.status === 'running') {
      step.status = 'queued';
      step.needsRecovery = true;
      step.error = 'A última ação foi interrompida e seu resultado é desconhecido.';
    } else if (step?.status === 'waiting_approval') {
      step.status = 'queued';
    }
    task.status = 'paused';
    task.error = 'Tarefa recuperada após a última sessão. Retome para continuar.';
    task.updatedAt = isoNow();
    recovered = true;
  }
  if (recovered) commit(false);

  function addTask({ name, goal, routineId, steps }) {
    const createdAt = isoNow();
    const task = {
      id: randomUUID(), name, goal, routineId, kind: routineId ? 'routine' : 'goal',
      status: steps ? 'queued' : 'planning', steps: steps ? makeSteps(steps) : [],
      nextIndex: 0, createdAt, updatedAt: createdAt,
    };
    data.tasks.unshift(task);
    return task;
  }

  function requireTask(id) {
    const task = data.tasks.find((entry) => entry.id === id);
    if (!task) throw new Error('Tarefa não encontrada.');
    return task;
  }

  function requireRoutine(id) {
    const routine = data.routines.find((entry) => entry.id === id);
    if (!routine) throw new Error('Rotina não encontrada.');
    return routine;
  }

  function runRoutine(routine) {
    if (data.tasks.some((task) => task.routineId === routine.id && UNFINISHED.has(task.status))) {
      throw new Error('Esta rotina já tem uma execução em andamento.');
    }
    addTask({ name: routine.name, routineId: routine.id, steps: cleanSteps(routine.steps) });
  }

  function startOperation(task, run, timeout, step) {
    const controller = new AbortController();
    const definition = step ? currentAction(step) : null;
    active = { taskId: task.id, controller, interruptible: !step || definition.action === 'wait' };
    const deadline = new Error(step ? 'Tempo limite da ação atingido.' : 'Tempo limite do planejamento atingido.');
    deadline.code = 'TIMED_OUT';
    const timeoutId = setTimeout(() => controller.abort(deadline), timeout);
    const interrupted = new Promise((resolve, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
    });
    const context = { signal: controller.signal, taskId: task.id, stepId: step?.id, kind: task.kind };
    const operation = Promise.resolve().then(() => {
      controller.signal.throwIfAborted();
      return run(context);
    });
    return Promise.race([operation, interrupted]).finally(() => {
      clearTimeout(timeoutId);
      active = null;
    });
  }

  async function planTask(task) {
    try {
      if (!plan) throw new Error('Configure um provedor de IA para planejar objetivos.');
      const tools = catalog(true);
      const response = await startOperation(task, (context) => plan(task.goal, structuredClone(tools), context), 45_000);
      if (task.status === 'canceled') return;
      const steps = cleanSteps(Array.isArray(response) ? response : response?.steps);
      for (const step of steps.flatMap((entry) => entry.fallback ? [entry, entry.fallback] : [entry])) {
        const offered = tools.find((tool) => tool.id === step.action);
        const folders = offered?.fields.find((param) => param.scope)?.options;
        if (!offered || (folders && !folders.some((folder) => folder.value === step.payload.folder))) {
          throw policyError('O plano solicitou uma ferramenta ou pasta fora das permissões atuais.');
        }
      }
      task.steps = makeSteps(steps);
      if (task.status !== 'paused') task.status = 'queued';
      update(task);
    } catch (error) {
      if (!['canceled', 'paused', 'planning'].includes(task.status)) return;
      if (error?.code === 'PAUSED') return;
      if (task.status === 'planning') finish(task, 'failed', outText(error));
    }
  }

  function requiresApproval(task, step, definition, stage, approved, recovery) {
    const descriptor = KNOWN_ACTIONS.get(definition.action);
    const folder = definition.payload.folder;
    if (folder && !grantedFolders().some(({ id }) => id === folder)) {
      throw policyError('A pasta desta ação não está autorizada.');
    }
    const policy = decisionFor(descriptor, definition.payload, {
      kind: task.kind, stage, approved, taskId: task.id, stepId: step.id,
    });
    if (policy.decision === 'deny') throw policyError(policy.reason || 'A ação está bloqueada pelas permissões atuais.');
    return !approved && (recovery || descriptor.approval === 'always' || policy.decision === 'confirm');
  }

  function waitForApproval(task, step) {
    task.status = 'waiting_approval';
    step.status = 'waiting_approval';
    update(task);
  }

  async function executeStep(task) {
    const step = task.steps[task.nextIndex];
    if (!step) {
      finish(task, 'completed');
      return;
    }
    let definition;
    try {
      definition = cleanAction(currentAction(step));
    } catch (error) {
      step.status = 'failed';
      step.error = outText(error);
      finish(task, 'failed', step.error);
      return;
    }
    const approved = step.approved === true;
    const recovery = step.needsRecovery === true;
    delete step.approved;

    try {
      if (requiresApproval(task, step, definition, 'preflight', approved, recovery)) {
        waitForApproval(task, step);
        return;
      }
      task.status = 'running';
      step.status = 'running';
      delete step.error;
      update(task);

      const result = await startOperation(task, (context) => {
        if (stopped || data.emergencyStopped || task.status === 'canceled') throw policyError('Tarefa interrompida.', 'CANCELED');
        if (task.status === 'paused') throw policyError('Tarefa pausada.', 'PAUSED');
        if (requiresApproval(task, step, definition, 'execute', approved, recovery)) {
          throw policyError('A ação passou a exigir confirmação.', 'APPROVAL_REQUIRED');
        }
        delete step.needsRecovery;
        if (definition.action === 'wait') return delay(definition.payload.seconds * 1_000, undefined, context);
        return runAction(definition.action, { ...definition.payload }, context);
      }, definition.action === 'wait' ? 65_000 : 30_000, step);
      if (task.status === 'canceled') return;
      step.result = safeResult(verifyResult(definition.action, result));
      step.attempts.push({ action: definition.action, variant: step.variant, status: 'completed', approved, result: step.result, at: isoNow() });
      step.status = 'completed';
      task.nextIndex += 1;
      if (task.nextIndex >= task.steps.length) {
        finish(task, 'completed');
        return;
      }
    } catch (error) {
      if (task.status === 'canceled') return;
      if (error?.code === 'APPROVAL_REQUIRED') {
        waitForApproval(task, step);
        return;
      }
      if (error?.code === 'PAUSED' || error?.cause?.code === 'PAUSED') {
        step.status = 'queued';
        update(task);
        return;
      }
      step.error = outText(error);
      const status = error?.code === 'PERMISSION_DENIED' ? 'denied' : 'failed';
      step.attempts.push({ action: definition.action, variant: step.variant, status, error: step.error, at: isoNow() });
      if (step.fallback && step.variant === 'primary' && error?.code !== 'TIMED_OUT' && error?.code !== 'PERMISSION_DENIED') {
        step.variant = 'fallback';
        step.status = 'queued';
      } else {
        step.status = 'failed';
        if (error?.code === 'TIMED_OUT') step.needsRecovery = true;
        finish(task, 'failed', step.error);
        return;
      }
    }
    if (task.status === 'running') task.status = 'queued';
    update(task);
  }

  function kick() {
    if (processing || stopped || data.emergencyStopped) return;
    processing = true;
    queueMicrotask(async () => {
      try {
        while (!stopped && !data.emergencyStopped) {
          const task = data.tasks.findLast((entry) => entry.status === 'planning' || entry.status === 'queued');
          if (!task) break;
          if (task.status === 'planning') await planTask(task);
          else await executeStep(task);
        }
      } finally {
        processing = false;
      }
    });
  }

  function interrupt(task, code) {
    if (active?.taskId !== task.id || (code === 'PAUSED' && !active.interruptible)) return;
    const message = code === 'PAUSED' ? 'Tarefa pausada.' : 'Tarefa cancelada.';
    active.controller.abort(Object.assign(new Error(message), { code }));
  }

  function cancelTask(task, status = 'canceled') {
    const step = task.steps[task.nextIndex];
    if (step && ['queued', 'running', 'waiting_approval'].includes(step.status)) {
      step.attempts.push({ action: currentAction(step)?.action, variant: step.variant, status, at: isoNow() });
      step.status = 'canceled';
      delete step.approved;
    }
    task.status = 'canceled';
    task.updatedAt = isoNow();
    delete task.error;
    interrupt(task, 'CANCELED');
  }

  function taskCommand(task, { command, stepId, variant }) {
    const step = task.steps[task.nextIndex];
    if (command === 'approve' || command === 'deny') {
      if (task.status !== 'waiting_approval' || step?.status !== 'waiting_approval'
          || step.id !== stepId || step.variant !== variant) {
        throw new Error('A ação aguardando aprovação mudou. Revise a tarefa antes de confirmar.');
      }
    }
    switch (command) {
      case 'pause':
        if (!['planning', 'queued', 'running', 'waiting_approval'].includes(task.status)) throw new Error('Esta tarefa não pode ser pausada.');
        if (step?.status === 'waiting_approval') step.status = 'queued';
        if (step) delete step.approved;
        task.status = 'paused';
        interrupt(task, 'PAUSED');
        break;
      case 'resume':
        if (task.status !== 'paused') throw new Error('Somente uma tarefa pausada pode ser retomada.');
        task.status = task.steps.length ? 'queued' : 'planning';
        break;
      case 'cancel':
        if (!UNFINISHED.has(task.status)) throw new Error('Esta tarefa já foi encerrada.');
        cancelTask(task);
        break;
      case 'retry':
        if (task.status !== 'failed') throw new Error('Somente uma tarefa que falhou pode ser repetida.');
        task.status = task.steps.length ? 'queued' : 'planning';
        if (step) step.status = 'queued';
        break;
      case 'approve':
        step.approved = true;
        step.status = 'queued';
        task.status = 'queued';
        break;
      case 'deny':
        cancelTask(task, 'denied');
        break;
      default: throw new Error('Comando de tarefa desconhecido.');
    }
    delete task.error;
    update(task);
  }

  function saveRoutine(input) {
    const previous = input.id != null ? requireRoutine(input.id) : null;
    const trigger = cleanTrigger(input.trigger);
    const enabled = input.enabled === true;
    const key = triggerKey(trigger);
    if (enabled && key && data.routines.some((entry) => entry.id !== previous?.id && entry.enabled && entry.trigger.type === trigger.type && triggerKey(entry.trigger) === key)) {
      throw new Error('Já existe uma rotina ativa com este gatilho.');
    }
    const next = {
      id: previous?.id ?? randomUUID(), name: cleanText(input.name, 100, 'Nome da rotina'),
      enabled, trigger, steps: cleanSteps(input.steps), days: cleanDays(input.days),
      createdAt: previous?.createdAt ?? isoNow(), updatedAt: isoNow(), lastRunKey: previous?.lastRunKey,
    };
    if (previous) data.routines[data.routines.indexOf(previous)] = next;
    else data.routines.unshift(next);
    publishedRoutines = true;
  }

  function checkSchedule(now) {
    if (stopped || data.emergencyStopped) return;
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const date = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
    let changed = false;
    for (const routine of data.routines) {
      if (!routine.enabled || routine.trigger.type !== 'daily' || routine.trigger.time !== time || routine.lastRunKey === date || !routine.days.includes(now.getDay())) continue;
      if (data.tasks.some((task) => task.routineId === routine.id && UNFINISHED.has(task.status))) continue;
      routine.lastRunKey = date;
      runRoutine(routine);
      changed = true;
    }
    if (changed) {
      commit();
      kick();
    }
  }

  function fireTrigger(input) {
    if (stopped || data.emergencyStopped) return false;
    const type = input.type;
    if (type !== 'voice' && type !== 'shortcut') throw new Error('Gatilho externo desconhecido.');
    if (type === 'voice' && (typeof input.value !== 'string' || input.value.length > 200)) return false;
    const key = type === 'voice'
      ? normalizeVoice(input.value)
      : normalizedShortcut(cleanText(input.value, 200, 'Gatilho'));
    const now = new Date();
    const matching = data.routines.find((routine) => routine.enabled && routine.trigger.type === type && routine.days.includes(now.getDay()) && triggerKey(routine.trigger) === key);
    if (!matching) return false;
    if (data.tasks.some((task) => task.routineId === matching.id && UNFINISHED.has(task.status))) return true;
    runRoutine(matching);
    commit();
    kick();
    return true;
  }

  const schedule = setInterval(() => checkSchedule(new Date()), 10_000);
  schedule.unref();

  const invoke = (action, input = {}) => {
    if (stopped) throw new Error('O serviço de tarefas foi encerrado.');
    if (data.emergencyStopped && ['tasks:create', 'tasks:command', 'routine:run'].includes(action)) {
      throw new Error('O modo de emergência está ativo. Reative as automações para continuar.');
    }
    switch (action) {
      case 'tasks:list': return snapshot();
      case 'tasks:create': {
        const goal = cleanGoal(input.goal);
        addTask({ name: goal.replace(/\s+/g, ' ').slice(0, 100), goal });
        commit();
        break;
      }
      case 'tasks:command': taskCommand(requireTask(input.id), input); break;
      case 'tasks:stop': {
        data.emergencyStopped = true;
        for (const task of data.tasks) if (UNFINISHED.has(task.status)) cancelTask(task);
        commit();
        break;
      }
      case 'tasks:unstop': data.emergencyStopped = false; commit(); break;
      case 'routine:save': saveRoutine(input); commit(); break;
      case 'routine:delete': {
        const routine = requireRoutine(input.id);
        data.routines.splice(data.routines.indexOf(routine), 1);
        publishedRoutines = true;
        commit();
        break;
      }
      case 'routine:run': runRoutine(requireRoutine(input.id)); commit(); break;
      case 'routine:trigger': fireTrigger(input); return snapshot();
      default: throw new Error('Ação de automação desconhecida.');
    }
    kick();
    return snapshot();
  };

  return {
    invoke,
    fireTrigger,
    checkSchedule,
    dispose() {
      if (stopped) return;
      stopped = true;
      clearInterval(schedule);
      const task = data.tasks.find((entry) => entry.id === active?.taskId);
      if (task) {
        const step = task.steps[task.nextIndex];
        if (step?.status === 'running') {
          step.status = 'queued';
          step.needsRecovery = true;
        }
        task.status = 'paused';
        update(task);
        active.controller.abort(Object.assign(new Error('Sessão encerrada.'), { code: 'PAUSED' }));
      }
    },
  };
}

module.exports = { createTasks, validateTaskSteps: cleanSteps };
