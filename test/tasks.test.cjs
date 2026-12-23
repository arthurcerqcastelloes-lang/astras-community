const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const { createTasks } = require('../desktop/tasks.cjs');

function fixture(t, options = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'astras-tasks-'));
  const services = [];
  function start(overrides = {}) {
    const service = createTasks({ dataDir, runAction: async () => ({ ok: true }), ...options, ...overrides });
    services.push(service);
    return service;
  }
  t.after(() => {
    for (const service of services.reverse()) service.dispose();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  return { service: start(), start, dataDir };
}

const currentTask = (service) => service.invoke('tasks:list').tasks[0];
const currentStep = (task) => task.steps[task.nextIndex];
const approve = (service, task) => {
  const step = currentStep(task);
  service.invoke('tasks:command', { id: task.id, command: 'approve', stepId: step.id, variant: step.variant });
};

async function awaitStatus(service, status) {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const task = currentTask(service);
    if (task?.status === status) return task;
    await delay(5);
  }
  assert.equal(currentTask(service)?.status, status);
}

function saveRoutine(service, options = {}) {
  return service.invoke('routine:save', {
    name: 'Minha rotina', enabled: true,
    steps: [{ action: 'inspectSystem' }],
    ...options,
  }).routines[0];
}

test('rejects invalid automation parameters and model-selected tools before executing', async (t) => {
  const calls = [];
  const { service } = fixture(t, {
    plan: async () => ({ steps: [{ action: 'inspectSystem' }, { action: 'openService', payload: { id: 'https://example.com' } }] }),
    runAction: async (...args) => calls.push(args),
  });
  assert.throws(() => saveRoutine(service, { steps: [{ action: 'shell', payload: { command: 'test' } }] }), /não está disponível/);
  assert.throws(() => saveRoutine(service, { steps: [{ action: 'setVolume', payload: { value: '35' } }] }), /inteiro/);
  assert.throws(() => saveRoutine(service, { steps: [{ action: 'inspectSystem', payload: { unexpected: true } }] }), /desconhecidos/);
  service.invoke('tasks:create', { goal: 'Verifique o PC.\nAbra o site solicitado.' });
  const task = await awaitStatus(service, 'failed');
  assert.match(task.error, /Serviço inválido/);
  assert.deepEqual(calls, []);
});

test('requires exact, fresh approval for each proposed goal step', async (t) => {
  const calls = [];
  const actions = [{ action: 'openApp', payload: { id: 'notepad' } }, { action: 'setVolume', payload: { value: 30 } }];
  const { service } = fixture(t, {
    plan: async () => actions,
    runAction: async (action, payload) => { calls.push({ action, payload }); return 'Feito'; },
  });
  service.invoke('tasks:create', { goal: 'Abra o Bloco de Notas e ajuste o volume.' });
  const first = await awaitStatus(service, 'waiting_approval');
  assert.deepEqual(calls, []);
  assert.throws(() => service.invoke('tasks:command', { id: first.id, command: 'approve' }), /Revise a tarefa/);
  approve(service, first);
  const second = await awaitStatus(service, 'waiting_approval');
  assert.equal(second.nextIndex, 1);
  assert.throws(() => approve(service, first), /Revise a tarefa/);
  assert.deepEqual(calls, actions.slice(0, 1));
  approve(service, second);
  const done = await awaitStatus(service, 'completed');
  assert.deepEqual(calls, actions);
  assert.equal(done.steps[0].result, 'Feito');
  assert.equal(done.steps[1].attempts[0].status, 'completed');
});

test('reads volume without approval and bounds window arrangement to the offered modes', async (t) => {
  const calls = [];
  const actions = [{ action: 'readVolume', payload: {} }, { action: 'arrangeWindows', payload: { mode: 'vertical' } }];
  const volume = { value: 45, muted: false };
  const { service } = fixture(t, {
    plan: async () => actions,
    runAction: async (action, payload) => {
      calls.push({ action, payload });
      return action === 'readVolume' ? volume : { ok: true };
    },
  });
  assert.throws(() => saveRoutine(service, {
    steps: [{ action: 'arrangeWindows', payload: { mode: 'maximize' } }],
  }), /Layout inválido/);
  assert.throws(() => saveRoutine(service, {
    steps: [{ action: 'readVolume', payload: { id: 'dispositivo' } }],
  }), /parâmetros desconhecidos/);
  service.invoke('tasks:create', { goal: 'Me diga o volume e organize as janelas lado a lado.' });
  const pending = await awaitStatus(service, 'waiting_approval');
  assert.deepEqual(pending.steps[0].result, volume);
  assert.deepEqual(calls, actions.slice(0, 1));
  approve(service, pending);
  await awaitStatus(service, 'completed');
  assert.deepEqual(calls, actions);
});

test('records a fallback and requires approval for sensitive steps even within a routine', async (t) => {
  const calls = [];
  const { service } = fixture(t, {
    runAction: async (action) => {
      calls.push(action);
      if (action === 'inspectSystem') throw new Error('Telemetria indisponível.');
      return { applied: true };
    },
  });
  const routine = saveRoutine(service, {
    steps: [{ action: 'inspectSystem', fallback: { action: 'setPowerProfile', payload: { profile: 'balanced' } } }],
  });
  service.invoke('routine:run', { id: routine.id });
  const pending = await awaitStatus(service, 'waiting_approval');
  assert.equal(currentStep(pending).variant, 'fallback');
  assert.deepEqual(calls, ['inspectSystem']);
  approve(service, pending);
  const done = await awaitStatus(service, 'completed');
  assert.deepEqual(done.steps[0].attempts.map((attempt) => attempt.status), ['failed', 'completed']);
  assert.deepEqual(calls, ['inspectSystem', 'setPowerProfile']);
});

test('pauses work, resumes a wait, and cancels without calling the next action', async (t) => {
  const calls = [];
  const { service } = fixture(t, { runAction: async (action) => calls.push(action) });
  const routine = saveRoutine(service, { steps: [{ action: 'wait', payload: { seconds: 2 } }, { action: 'inspectSystem' }] });
  service.invoke('routine:run', { id: routine.id });
  const task = await awaitStatus(service, 'running');
  service.invoke('tasks:command', { id: task.id, command: 'pause' });
  assert.equal((await awaitStatus(service, 'paused')).nextIndex, 0);
  service.invoke('tasks:command', { id: task.id, command: 'resume' });
  await awaitStatus(service, 'running');
  service.invoke('tasks:command', { id: task.id, command: 'cancel' });
  const canceled = await awaitStatus(service, 'canceled');
  assert.equal(canceled.steps[0].status, 'canceled');
  assert.deepEqual(calls, []);
});

test('persists routines, recovers interrupted execution, and asks before restarting it', async (t) => {
  const { service, start, dataDir } = fixture(t, { runAction: async () => new Promise(() => {}) });
  const routine = saveRoutine(service);
  service.invoke('routine:run', { id: routine.id });
  const running = await awaitStatus(service, 'running');
  const previous = JSON.parse(fs.readFileSync(path.join(dataDir, 'tasks.json'), 'utf8'));
  assert.equal(previous.tasks[0].status, 'running');
  service.dispose();
  // Restore the record that would remain after an unexpected process exit.
  fs.writeFileSync(path.join(dataDir, 'tasks.json'), JSON.stringify(previous));
  const recovered = start({ runAction: async () => 'recuperado' });
  assert.equal(recovered.invoke('tasks:list').routines[0].id, routine.id);
  assert.equal(currentTask(recovered).status, 'paused');
  recovered.invoke('tasks:command', { id: running.id, command: 'resume' });
  approve(recovered, await awaitStatus(recovered, 'waiting_approval'));
  assert.equal((await awaitStatus(recovered, 'completed')).steps[0].result, 'recuperado');
});

test('matches normalized voice commands and guards schedules with a persistent emergency stop', async (t) => {
  const { service, start } = fixture(t);
  const time = new Date(2025, 4, 5, 9, 30);
  saveRoutine(service, { name: 'Voz', trigger: { type: 'voice', phrase: 'Modo reunião' } });
  saveRoutine(service, { name: 'Agendada', trigger: { type: 'daily', time: '09:30' }, days: [1] });
  assert.equal(service.fireTrigger({ type: 'voice', value: 'Modo REUNIAO!' }), true);
  await awaitStatus(service, 'completed');
  service.checkSchedule(time);
  await awaitStatus(service, 'completed');
  service.checkSchedule(time);
  assert.equal(service.invoke('tasks:list').tasks.length, 2);
  assert.equal(service.invoke('tasks:stop').emergencyStopped, true);
  assert.equal(service.fireTrigger({ type: 'voice', value: 'Modo reunião' }), false);
  service.dispose();
  const restarted = start();
  assert.equal(restarted.invoke('tasks:list').emergencyStopped, true);
  assert.throws(() => restarted.invoke('tasks:create', { goal: 'Faça uma coisa' }), /emergência/);
  assert.equal(restarted.invoke('tasks:unstop').emergencyStopped, false);
  assert.equal(restarted.fireTrigger({ type: 'voice', value: 'Modo reunião' }), true);
  await awaitStatus(restarted, 'completed');
});

test('runs window arrangement from the matching configured voice routine and lets unrelated dictation reach chat', async (t) => {
  const calls = [];
  const { service } = fixture(t, { runAction: async (action, payload) => { calls.push({ action, payload }); } });
  const step = { action: 'arrangeWindows', payload: { mode: 'cascade' } };
  const routine = saveRoutine(service, {
    trigger: { type: 'voice', phrase: 'Organizar janelas' }, steps: [step],
  });
  assert.equal(service.fireTrigger({ type: 'voice', value: 'Organizar janelas amanhã' }), false);
  assert.equal(service.fireTrigger({ type: 'voice', value: 'Uma pergunta longa. '.repeat(20) }), false);
  assert.equal(service.fireTrigger({ type: 'voice', value: 'Organizar janelas!' }), true);
  const completed = await awaitStatus(service, 'completed');
  assert.equal(completed.routineId, routine.id);
  assert.deepEqual(calls, [step]);
});

test('applies manual, smart, and autonomous decisions and honors built-in confirmations', async (t) => {
  let mode = 'manual';
  let allowed = new Set(['arrangeWindows', 'setVolume', 'setPowerProfile']);
  const calls = [];
  const { service } = fixture(t, {
    authorize(action, _payload, { effect }) {
      if (!allowed.has(action)) return { decision: 'deny', reason: 'Permissão desabilitada.' };
      if (mode === 'manual' && effect === 'change') return 'confirm';
      if (mode === 'smart' && action === 'setVolume') return 'confirm';
      return 'allow';
    },
    plan: async () => [
      { action: 'arrangeWindows', payload: { mode: 'vertical' } },
      { action: 'setVolume', payload: { value: 35 } },
      { action: 'setPowerProfile', payload: { profile: 'balanced' } },
    ],
    runAction: async (action) => { calls.push(action); return { ok: true }; },
  });
  const manual = saveRoutine(service, {
    steps: [{ action: 'arrangeWindows', payload: { mode: 'vertical' } }],
  });
  service.invoke('routine:run', { id: manual.id });
  const pending = await awaitStatus(service, 'waiting_approval');
  assert.deepEqual(calls, []);
  approve(service, pending);
  assert.equal((await awaitStatus(service, 'completed')).steps[0].attempts[0].approved, true);

  mode = 'smart';
  service.invoke('tasks:create', { goal: 'Organize as janelas, ajuste o volume e configure a energia.' });
  const smart = await awaitStatus(service, 'waiting_approval');
  assert.equal(currentStep(smart).action, 'setVolume');
  assert.deepEqual(calls, ['arrangeWindows', 'arrangeWindows']);

  mode = 'autonomous';
  approve(service, smart);
  const sensitive = await awaitStatus(service, 'waiting_approval');
  assert.equal(currentStep(sensitive).action, 'setPowerProfile');
  allowed = new Set(['arrangeWindows', 'setVolume']);
  approve(service, sensitive);
  const blocked = await awaitStatus(service, 'failed');
  assert.equal(currentStep(blocked).attempts[0].status, 'denied');
  assert.match(blocked.error, /Permissão desabilitada/);
  assert.deepEqual(calls, ['arrangeWindows', 'arrangeWindows', 'setVolume']);
});

test('rechecks authorization just before dispatch and does not use a fallback to bypass denial', async (t) => {
  let revoked = false;
  const calls = [];
  const { service } = fixture(t, {
    authorize: (action) => revoked && action === 'openApp' ? 'deny' : 'allow',
    onUpdate(snapshot) {
      if (snapshot.tasks[0]?.status === 'running') revoked = true;
    },
    runAction: async (action) => calls.push(action),
  });
  const routine = saveRoutine(service, {
    steps: [{ action: 'openApp', payload: { id: 'notepad' }, fallback: { action: 'notify', payload: { title: 'Teste', message: 'Teste' } } }],
  });
  service.invoke('routine:run', { id: routine.id });
  const denied = await awaitStatus(service, 'failed');
  assert.deepEqual(calls, []);
  assert.equal(currentStep(denied).attempts[0].status, 'denied');
});

test('limits folder tools to symbolic scopes and verifies the filesystem broker result', async (t) => {
  const calls = [];
  const scope = { id: 'folder-123', label: 'Documentos', path: '/private/documents' };
  const { service } = fixture(t, {
    listFolders: () => [scope, { id: 'readonly', label: 'Leitura' }],
    authorize(action, payload) {
      if (action === 'createFolder' && payload.folder === 'readonly') return 'deny';
      return 'allow';
    },
    plan: async (_goal, tools) => {
      assert.equal(JSON.stringify(tools).includes(scope.path), false);
      assert.deepEqual(tools.find(({ id }) => id === 'createFolder').fields[0].options, [{ value: scope.id, label: scope.label }]);
      return [
        { action: 'listFolder', payload: { folder: scope.id } },
        { action: 'findFiles', payload: { folder: scope.id, query: 'relatório' } },
        { action: 'createFolder', payload: { folder: scope.id, name: 'Concluídos' } },
      ];
    },
    runAction: async (action, payload) => {
      calls.push({ action, payload });
      return action === 'createFolder' ? { created: false } : { total: 0 };
    },
  });
  assert.throws(() => saveRoutine(service, {
    steps: [{ action: 'listFolder', payload: { folder: scope.path } }],
  }), /pasta autorizada/);
  assert.throws(() => saveRoutine(service, {
    steps: [{ action: 'createFolder', payload: { folder: scope.id, name: '../outro' } }],
  }), /nome de arquivo ou pasta válido/);
  service.invoke('tasks:create', { goal: 'Liste e procure na pasta e depois crie a subpasta.' });
  const failed = await awaitStatus(service, 'failed');
  assert.deepEqual(calls.map(({ action }) => action), ['listFolder', 'findFiles', 'createFolder']);
  assert.match(failed.error, /não foi verificada/);
});
