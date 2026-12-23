const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createTasks } = require('../desktop/tasks.cjs');
const { createExtensions } = require('../desktop/extensions.cjs');

function fixture(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'astras-extensions-'));
  const manifestPath = path.join(dataDir, 'manifest.json');
  const executed = [];
  const tasks = createTasks({ dataDir, runAction: async (id) => executed.push(id) });
  const confirmations = [];
  let nextApproval = true;
  let nextChoice = manifestPath;
  const open = () => createExtensions({
    dataDir, tasks,
    pickManifest: async () => nextChoice,
    confirm: async (dialog) => { confirmations.push(dialog); return nextApproval; },
  });
  function write(overrides = {}) {
    fs.writeFileSync(manifestPath, JSON.stringify({
      manifestVersion: 1,
      id: 'local.produtividade', name: 'Produtividade', description: 'Modelos para organizar o computador.', version: '1.0.0',
      permissions: ['inspectSystem', 'setPowerProfile'],
      routines: [{
        id: 'medir', name: 'Medir uso', steps: [{ action: 'inspectSystem', fallback: { action: 'setPowerProfile', payload: { profile: 'balanced' } } }],
      }],
      ...overrides,
    }));
  }
  t.after(() => {
    tasks.dispose();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  return { extensions: open(), open, tasks, manifestPath, confirmations, executed, write, select: (choice) => { nextChoice = choice; }, approve: (value) => { nextApproval = value; } };
}

test('previews exact permissions and copies an authorized extension routine without executing it', async (t) => {
  const { extensions, tasks, confirmations, executed, write, open } = fixture(t);
  write();
  const installed = (await extensions.invoke('extensions:install')).extensions[0];
  assert.equal(installed.enabled, false);
  assert.match(confirmations[0].detail, /Consultar desempenho \[inspectSystem\]/);
  assert.match(confirmations[0].detail, /\[setPowerProfile\] \(confirmação por execução\)/);
  await assert.rejects(extensions.invoke('extensions:addRoutine', { id: installed.id, routineId: 'medir' }), /Ative/);
  await extensions.invoke('extensions:setEnabled', { id: installed.id, enabled: true });
  const copy = await extensions.invoke('extensions:addRoutine', { id: installed.id, routineId: 'medir' });
  assert.deepEqual(executed, []);
  const routine = tasks.invoke('tasks:list').routines[0];
  assert.equal(copy.routineId, routine.id);
  assert.deepEqual(routine.trigger, { type: 'manual' });
  assert.equal(routine.enabled, false);
  assert.equal((await open().invoke('extensions:list')).extensions[0].enabled, true);
  assert.deepEqual((await extensions.invoke('extensions:uninstall', { id: installed.id })).extensions, []);
  assert.equal(tasks.invoke('tasks:list').routines[0].id, copy.routineId);
});

test('rejects undeclared fallback permissions, scripts, duplicate templates and automatic triggers', async (t) => {
  const { extensions, confirmations, write } = fixture(t);
  write({ permissions: ['inspectSystem'] });
  await assert.rejects(extensions.invoke('extensions:install'), /exatamente as ações/);
  write({ entrypoint: 'file.js' });
  await assert.rejects(extensions.invoke('extensions:install'), /campos inválidos/);
  const template = { id: 'exemplo', name: 'Exemplo', steps: [{ action: 'inspectSystem' }] };
  write({ permissions: ['inspectSystem'], routines: [template, template] });
  await assert.rejects(extensions.invoke('extensions:install'), /duplicado/);
  write({ permissions: ['inspectSystem'], routines: [{ ...template, trigger: { type: 'daily', time: '06:00' } }] });
  await assert.rejects(extensions.invoke('extensions:install'), /campos inválidos/);
  assert.equal(confirmations.length, 0);
  assert.deepEqual((await extensions.invoke('extensions:list')).extensions, []);
});

test('keeps prior version on refusal and reloads the disabled upgrade with its history', async (t) => {
  const { extensions, open, approve, write } = fixture(t);
  write({ version: '1.2.0' });
  const { id } = (await extensions.invoke('extensions:install')).extensions[0];
  await extensions.invoke('extensions:setEnabled', { id, enabled: true });
  write({ version: '1.1.9' });
  await assert.rejects(extensions.invoke('extensions:install'), /versão superior/);
  write({ version: '1.10.0' });
  approve(false);
  const refused = await extensions.invoke('extensions:install');
  assert.equal(refused.canceled, true);
  assert.equal(refused.extensions[0].version, '1.2.0');
  assert.equal(refused.extensions[0].enabled, true);
  approve(true);
  await extensions.invoke('extensions:install');
  const { extensions: installed } = await open().invoke('extensions:list');
  assert.equal(installed[0].version, '1.10.0');
  assert.equal(installed[0].enabled, false);
  assert.deepEqual(installed[0].history.map((entry) => entry.event), ['install', 'update']);
});

test('handles canceled selection and rejects oversized or invalid UTF-8 inputs', async (t) => {
  const { extensions, select, manifestPath, confirmations } = fixture(t);
  select(null);
  assert.equal((await extensions.invoke('extensions:install')).canceled, true);
  select(manifestPath);
  fs.writeFileSync(manifestPath, Buffer.alloc(64 * 1024 + 1, 'a'));
  await assert.rejects(extensions.invoke('extensions:install'), /64 KiB/);
  fs.writeFileSync(manifestPath, Buffer.from([0xc0, 0xaf]));
  await assert.rejects(extensions.invoke('extensions:install'), /UTF-8/);
  assert.equal(confirmations.length, 0);
});
