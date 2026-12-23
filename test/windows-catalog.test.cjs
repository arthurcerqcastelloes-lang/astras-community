const assert = require('node:assert/strict');
const test = require('node:test');
const { createShortcuts } = require('../desktop/windows/shortcuts.cjs');
const { createWindowActions } = require('../desktop/windows/window-actions.cjs');

const eligibleShortcut = {
  name: 'Editor',
  source: 'desktop',
  shortcut: String.raw`C:\Users\Astras\Desktop\Editor.lnk`,
  target: String.raw`C:\Program Files\Editor\editor.exe`,
};

test('shortcut catalog exposes stable safe local entries and always revalidates the selected path', async () => {
  const nativeCalls = [];
  const launched = [];
  let resolved = eligibleShortcut;
  const catalog = createShortcuts({
    supported: true,
    native: async (action, data) => {
      nativeCalls.push([action, data]);
      if (action === 'shortcuts-verify') return resolved;
      return { shortcuts: [
        eligibleShortcut,
        eligibleShortcut,
        { ...eligibleShortcut, shortcut: String.raw`C:\Users\Astras\Desktop\Cmd.lnk`, target: String.raw`C:\Windows\System32\CMD.EXE` },
        { ...eligibleShortcut, shortcut: String.raw`C:\Users\Astras\Desktop\Remote.lnk`, target: String.raw`\\remote\Share\payload.exe` },
        { ...eligibleShortcut, shortcut: String.raw`C:\Users\Astras\Desktop\Script.lnk`, target: String.raw`C:\App\launch.ps1` },
        { ...eligibleShortcut, shortcut: String.raw`C:\Users\Astras\Desktop\Traversal.lnk`, target: String.raw`C:\App\..\runner.exe` },
        { ...eligibleShortcut, source: 'random-folder' },
      ] };
    },
    launch: async (...args) => { launched.push(args); },
  });
  const first = await catalog.list({});
  assert.equal(first.supported, true);
  assert.equal(first.shortcuts.length, 1);
  const entry = first.shortcuts[0];
  assert.deepEqual(Object.keys(entry).sort(), ['id', 'name', 'source', 'target']);
  assert.deepEqual(catalog.describe(entry.id), entry);
  assert.equal((await catalog.list({})).shortcuts[0].id, entry.id);
  assert.equal(nativeCalls.length, 1);
  assert.equal((await catalog.list({ refresh: true })).shortcuts[0].id, entry.id);
  assert.equal(nativeCalls.length, 2);
  await assert.rejects(catalog.open(eligibleShortcut.shortcut), /Atualize/u);
  assert.deepEqual(await catalog.open(entry.id), { ok: true, id: entry.id, name: 'Editor' });
  assert.deepEqual(nativeCalls.at(-1), ['shortcuts-verify', { source: 'desktop', shortcut: eligibleShortcut.shortcut }]);
  assert.deepEqual(launched, [[eligibleShortcut.target]]);
  resolved = { ...eligibleShortcut, target: String.raw`C:\Program Files\Outro\start.exe` };
  await assert.rejects(catalog.open(entry.id), /mudou/u);
  assert.equal(launched.length, 1);
});

const visibleWindow = {
  handle: '12abc',
  pid: 900,
  thread: 67,
  started: '638949460200500000',
  className: 'RegisteredApplication',
  title: 'Editor local',
  app: 'Editor',
  status: 'minimized',
};

test('window control looks up opaque current IDs and passes controlled identity fields only', async () => {
  const calls = [];
  let result = { ok: true };
  let time = 1_000;
  const windowActions = createWindowActions({
    supported: true,
    ownerPid: 123,
    now: () => time,
    native: async (action, payload) => {
      calls.push([action, payload]);
      return action === 'windows-catalog' ? {
        windows: [visibleWindow, { ...visibleWindow, pid: 123 }, { ...visibleWindow, handle: '00fake' }],
      } : result;
    },
  });
  const { supported, windows } = await windowActions.list();
  assert.equal(supported, true);
  assert.equal(windows.length, 1);
  const [entry] = windows;
  assert.deepEqual(Object.keys(entry).sort(), ['app', 'id', 'status', 'title']);
  assert.equal(entry.status, 'minimized');
  assert.notEqual(entry.id, visibleWindow.handle);
  await assert.rejects(windowActions.control({ id: '12abc', operation: 'maximize' }), /Atualize/u);
  await assert.rejects(windowActions.control({ id: entry.id, operation: 'shell' }), /indisponível/u);
  assert.equal(calls.length, 1);
  assert.deepEqual(await windowActions.control({ id: entry.id, operation: 'restore', pid: 1 }), {
    ok: true, id: entry.id, operation: 'restore',
  });
  assert.deepEqual(calls.at(-1), ['windows-control', {
    operation: 'restore', handle: '12abc', pid: 900, thread: 67,
    className: 'RegisteredApplication', started: visibleWindow.started, ownerPid: 123,
  }]);
  result = { ok: false, error: 'foreground' };
  await assert.rejects(windowActions.control({ id: entry.id, operation: 'focus' }), /manteve o foco/u);
  result = { ok: false, error: 'unavailable' };
  await assert.rejects(windowActions.control({ id: entry.id, operation: 'minimize' }), /foi fechada/u);
  time += 91_000;
  await assert.rejects(windowActions.control({ id: entry.id, operation: 'minimize' }), /Atualize/u);
  assert.equal((await windowActions.list()).windows[0].id, entry.id);
});

test('catalogues and mutations explicitly report native features as unsupported', async () => {
  const disabled = { supported: false, native: () => assert.fail('Native work should not run') };
  const shortcuts = createShortcuts(disabled);
  const windows = createWindowActions(disabled);
  assert.deepEqual(await shortcuts.list({}), { supported: false, shortcuts: [] });
  assert.deepEqual(await windows.list(), { supported: false, windows: [] });
  await assert.rejects(shortcuts.open('none'), /Windows/u);
  await assert.rejects(windows.control({ id: 'none', operation: 'focus' }), /Windows/u);
});

test('window capture identity is fresh, stable across title changes and separate from control grants', async () => {
  let rows = [visibleWindow];
  let now = 1000;
  const calls = [];
  const actions = createWindowActions({
    supported: true, ownerPid: 123, now: () => now,
    native: async (name, payload) => {
      calls.push([name, payload]);
      return name === 'windows-catalog' ? { windows: rows } : { ok: true };
    },
  });
  const sourceId = 'window:' + BigInt('0x' + visibleWindow.handle) + ':0';
  const initial = await actions.captureWindowIdentity(sourceId);
  assert.deepEqual(Object.keys(initial).sort(), ['app', 'identity']);
  assert.equal(initial.app, 'Editor');
  assert.match(initial.identity, /^[0-9a-f]{64}$/u);
  const { windows } = await actions.list();
  rows = [{ ...visibleWindow, title: 'Documento diferente', handle: '00012ABC' }];
  assert.deepEqual(await actions.captureWindowIdentity(sourceId), initial);
  now += 91_000;
  await actions.captureWindowIdentity(sourceId);
  await assert.rejects(actions.control({ id: windows[0].id, operation: 'focus' }), /Atualize/u);
  rows = [{ ...visibleWindow, started: '638949460200500100' }];
  assert.notEqual((await actions.captureWindowIdentity(sourceId)).identity, initial.identity);
  rows = [{ ...visibleWindow, pid: 123 }];
  assert.equal(await actions.captureWindowIdentity(sourceId), null);
  rows = [visibleWindow, { ...visibleWindow, pid: 400 }];
  assert.equal(await actions.captureWindowIdentity(sourceId), null);
  rows = [];
  assert.equal(await actions.captureWindowIdentity(sourceId), null);
  assert.ok(calls.every(([name]) => name === 'windows-catalog'));
});

test('window capture source IDs reject unknown formats and retain full 64-bit handle width', async () => {
  const calls = [];
  const actions = createWindowActions({
    supported: true, ownerPid: 123,
    native: async (name) => {
      calls.push(name);
      return { windows: [{ ...visibleWindow, handle: 'fffffffffffffff1' }] };
    },
  });
  for (const invalid of ['screen:1:0', 'window:0:0', 'window:001:0', 'Window:1:0', 'window:1:1', 'window:1:0\n',
    'window:18446744073709551616:0', 'window:-9223372036854775809:0', null]) {
    assert.equal(await actions.captureWindowIdentity(invalid), null);
  }
  assert.equal(calls.length, 0);
  const signed = await actions.captureWindowIdentity('window:-15:0');
  assert.ok(signed);
  assert.deepEqual(await actions.captureWindowIdentity('window:18446744073709551601:0'), signed);
  const disabled = createWindowActions({ supported: false, native: () => assert.fail('unexpected native call') });
  assert.equal(await disabled.captureWindowIdentity('window:1:0'), null);
  const failed = createWindowActions({ supported: true, native: () => { throw new Error('Native window query failed'); } });
  assert.equal(await failed.captureWindowIdentity('window:1:0'), null);
});
