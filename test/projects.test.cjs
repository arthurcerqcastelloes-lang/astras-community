const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createProjects } = require('../desktop/projects.cjs');
const { createSettings } = require('../desktop/settings.cjs');

test('project permissions, text editing, backup restoration and restricted filesystem', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'astras-project-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dataDir = path.join(root, 'data');
  const projectRoot = path.join(root, 'project');
  await fs.mkdir(dataDir);
  await fs.mkdir(projectRoot);
  await fs.writeFile(path.join(projectRoot, 'example.txt'), 'original');
  await fs.writeFile(path.join(projectRoot, '.env'), 'ignored');
  await fs.writeFile(path.join(root, 'outside.txt'), 'outside');
  await fs.symlink(path.join(root, 'outside.txt'), path.join(projectRoot, 'linked.txt'));
  let approved = false;
  const projects = createProjects({
    dataDir, shell: {}, pickGranted: (kind, filename) => kind === 'directory' && filename === projectRoot,
    confirm: async () => approved,
  });
  await assert.rejects(projects.invoke('projects:add', { path: root }), /seletor/);
  const project = await projects.invoke('projects:add', { path: projectRoot });
  const { id } = project;
  assert.deepEqual((await projects.invoke('projects:files', { id })).files, ['example.txt']);
  assert.equal((await projects.invoke('projects:read', { id, path: 'example.txt' })).content, 'original');
  await assert.rejects(projects.invoke('projects:read', { id, path: '../outside.txt' }), /arquivo regular/);
  await assert.rejects(projects.invoke('projects:read', { id, path: 'linked.txt' }), /arquivo regular/);
  await assert.rejects(projects.invoke('projects:write', { id, path: 'example.txt', content: 'novo' }), /cancelada/);
  approved = true;
  const write = await projects.invoke('projects:write', { id, path: 'example.txt', content: 'novo' });
  assert.equal(write.backup, true);
  assert.equal((await projects.invoke('projects:read', { id, path: 'example.txt' })).content, 'novo');
  await projects.invoke('projects:restore', { id, path: 'example.txt' });
  assert.equal((await projects.invoke('projects:read', { id, path: 'example.txt' })).content, 'original');
  await assert.rejects(projects.invoke('projects:run', { id, command: 'cmd /c exit' }), /indisponível/);
  await projects.invoke('projects:remove', { id });
  assert.equal((await projects.invoke('projects:list')).projects.length, 0);
  assert.equal(await fs.readFile(path.join(projectRoot, 'example.txt'), 'utf8'), 'original');
});

test('settings survive reload and exclude credentials and native ownership keys', async t => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'astras-settings-test-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const settings = createSettings(dataDir);
  const result = settings.update({ userName: 'Pessoa', apiKey: 'test', mode: 'gamer', screenCapture: 'true' });
  assert.equal(result.userName, 'Pessoa');
  assert.equal(result.apiKey, undefined);
  assert.equal(result.mode, 'full');
  assert.equal(result.screenCapture, false);
  settings.update({ mode: 'mini' }, true);
  assert.equal(createSettings(dataDir).get().mode, 'mini');
  assert.throws(() => settings.update({ excludedApps: ['Aplicativo', {}] }), /exclusão/);
});

test('Windows starts the interactive mascot for untouched 1.0 settings and retains an explicit opt-out', async t => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'astras-mascot-settings-test-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const saved = path.join(dataDir, 'settings.json');
  await fs.writeFile(saved, JSON.stringify({
    overlay: { enabled: false, alwaysOnTop: true, clickThrough: false, autoHideGaming: true },
  }));
  const firstOpen = createSettings(dataDir, { showDesktopMascot: true });
  assert.equal(firstOpen.get().overlay.enabled, true);
  firstOpen.update({ overlay: { ...firstOpen.get().overlay, enabled: false } }, true);
  assert.equal(createSettings(dataDir, { showDesktopMascot: true }).get().overlay.enabled, false);
  await fs.writeFile(saved, JSON.stringify({ mascot: { behavior: 'fixed' }, overlay: { enabled: false } }));
  assert.equal(createSettings(dataDir, { showDesktopMascot: true }).get().overlay.enabled, false);
});

test('voz é habilitada na atualização inicial do Windows e a escolha posterior é mantida', async t => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'astras-voice-settings-test-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const filename = path.join(dataDir, 'settings.json');
  await fs.writeFile(filename, JSON.stringify({ voiceEnabled: false, voice: { continuous: false } }));
  const update = createSettings(dataDir, { showDesktopMascot: true });
  assert.equal(update.get().voiceEnabled, true);
  assert.equal(update.get().voice.continuous, false);
  update.update({ voiceEnabled: false });
  assert.equal(createSettings(dataDir, { showDesktopMascot: true }).get().voiceEnabled, false);
});
