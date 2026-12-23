const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPermissions } = require('../desktop/permissions.cjs');

function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'astras-scope-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const dataDir = path.join(base, 'state');
  const folder = path.join(base, 'pasta');
  fs.mkdirSync(folder);
  return { base, dataDir, folder, permissions: createPermissions({ dataDir }) };
}

test('persistent folder permissions are scoped, revocable, and revalidate the original inode', t => {
  const { base, dataDir, folder, permissions } = fixture(t);
  assert.throws(() => permissions.addFolder(base, 'write'), /pasta pessoal/);
  const grant = permissions.addFolder(folder, 'read').folders[0];
  assert.throws(() => permissions.getScope(grant.id, { write: true }), /leitura/);
  assert.equal(createPermissions({ dataDir }).getScope(grant.id).path, folder);
  assert.equal(permissions.addFolder(folder, 'write').folders[0].id, grant.id);
  const substitute = path.join(base, 'outra');
  fs.renameSync(folder, substitute);
  fs.mkdirSync(folder);
  assert.throws(() => permissions.getScope(grant.id), /pasta mudou/);
  permissions.removeFolder(grant.id);
  assert.throws(() => permissions.getScope(grant.id), /revogada/);
});

test('refuses symlink selection and never exposes folder paths to the task planner', t => {
  const { base, folder, permissions } = fixture(t);
  const link = path.join(base, 'link');
  fs.symlinkSync(folder, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => permissions.addFolder(link, 'read'), /pasta pessoal/);
  const grant = permissions.addFolder(folder, 'write').folders[0];
  assert.deepEqual(permissions.listFolders(), []);
  permissions.setCapability('files:read', true);
  assert.deepEqual(permissions.listFolders(), [{ id: grant.id, label: grant.label }]);
  assert.equal(permissions.authorize('listFolder', { folder: grant.id }), 'allow');
  assert.equal(permissions.authorize('createFolder', { folder: grant.id }).decision, 'deny');
  permissions.setCapability('files:write', true);
  assert.equal(permissions.authorize('createFolder', { folder: grant.id }), 'confirm');
});

test('manual, smart and autonomous retain sensitive approval and reject unregistered actions', t => {
  const { permissions } = fixture(t);
  assert.equal(permissions.authorize('setVolume', {}), 'confirm');
  permissions.setMode('smart');
  assert.equal(permissions.authorize('setVolume', {}), 'allow');
  assert.equal(permissions.authorize('launchGame', {}), 'confirm');
  permissions.setMode('autonomous');
  assert.equal(permissions.authorize('launchGame', {}), 'allow');
  assert.equal(permissions.authorize('setPowerProfile', {}, { approved: true }), 'confirm');
  assert.equal(permissions.authorize('executeShell', {}).decision, 'deny');
  permissions.setCapability('audio:control', false);
  assert.equal(permissions.authorize('setVolume', {}, { approved: true }).decision, 'deny');
});

test('emergency aborts the existing signal, persists, and explicitly rearms on a new signal', t => {
  const { permissions, dataDir } = fixture(t);
  const pending = permissions.signal();
  permissions.stop();
  assert.ok(pending.aborted);
  assert.throws(() => permissions.assertActive(), /interrompido/);
  assert.equal(createPermissions({ dataDir }).authorize('readVolume', {}).decision, 'deny');
  permissions.rearm();
  assert.ok(!permissions.signal().aborted);
  assert.ok(pending.aborted);
  assert.equal(permissions.authorize('readVolume', {}), 'allow');
});

test('an upgrade with an already enabled routine preserves its low-risk actions', t => {
  const { base } = fixture(t);
  const dataDir = path.join(base, 'legacy');
  fs.mkdirSync(dataDir);
  fs.writeFileSync(path.join(dataDir, 'tasks.json'), JSON.stringify({
    version: 1, routines: [{ enabled: true }], emergencyStopped: false,
  }));
  const upgraded = createPermissions({ dataDir });
  assert.equal(upgraded.snapshot().mode, 'smart');
  assert.equal(upgraded.authorize('launchGame', {}, { kind: 'routine' }), 'allow');
  assert.equal(upgraded.authorize('launchGame', {}, { kind: 'goal' }), 'confirm');
  assert.equal(upgraded.authorize('setPowerProfile', {}, { kind: 'routine' }), 'confirm');
});

test('saved manual mode cannot be upgraded by creating and enabling a new routine', t => {
  const { dataDir, permissions } = fixture(t);
  assert.equal(permissions.snapshot().mode, 'manual');
  fs.writeFileSync(path.join(dataDir, 'tasks.json'), JSON.stringify({ version: 1, routines: [{ enabled: true }] }));
  assert.equal(createPermissions({ dataDir }).snapshot().mode, 'manual');
});
