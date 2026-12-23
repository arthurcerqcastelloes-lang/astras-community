const assert = require('node:assert/strict');
const test = require('node:test');
const { createProgramTools } = require('../desktop/windows/program-tools.cjs');

function fixture() {
  const windows = new Map([
    ['note-id', { handle: 'ab12', pid: 701, thread: 902, started: '12345678', className: 'Notepad',
      title: 'arquivo particular.txt', app: 'notepad', status: 'normal', hung: false }],
    ['browser-id', { handle: 'f47', pid: 702, thread: 903, started: '12345679', className: 'Chrome_WidgetWin_1',
      title: 'Página particular', app: 'chrome', status: 'normal', hung: true }],
    ['shell-id', { handle: 'cc19', pid: 703, thread: 904, started: '12345680', className: 'Progman',
      title: 'Programa', app: 'explorer', status: 'normal', hung: false }],
  ]);
  const invoked = [];
  const opened = [];
  let nativeError;
  const tools = createProgramTools({
    supported: true, appPid: 900,
    shell: { openExternal: async uri => { opened.push(uri); } },
    launchExplorer: async () => { opened.push('explorer'); },
    listWindows: async () => ({ windows: [...windows.keys()].map(id => ({ id })) }),
    resolveWindow: id => {
      if (!windows.has(id)) throw new Error('Atualize a lista.');
      return windows.get(id);
    },
    native: async (name, args) => {
      invoked.push([name, args]);
      if (nativeError) return { ok: false, error: nativeError };
      if (name === 'programs-inspect') return { ok: true, truncated: true, structure: [
        { role: 'Window', depth: 0, name: 'texto privado' }, { role: 'Button', depth: 1, value: 'oculto' },
        { role: 'Input', depth: 1 }, { role: 'Window', depth: 6 }, null,
      ] };
      return { ok: true };
    },
  });
  return { ...tools, invoked, opened, setNativeError: error => { nativeError = error; } };
}

test('programs inventory recognizes hung Windows applications and bounds allowed actions', async () => {
  const f = fixture();
  const result = await f.invoke('programs:list');
  assert.equal(result.supported, true);
  assert.deepEqual(result.programs[0], { id: 'note-id', app: 'notepad', title: 'arquivo particular.txt',
    status: 'normal', canInspect: true, canClose: true });
  assert.deepEqual(result.programs[1], { id: 'browser-id', app: 'chrome', title: 'Página particular',
    status: 'notResponding', canInspect: false, canClose: true });
  assert.equal(result.programs[2].canClose, false);
  assert.equal(result.programs[2].canInspect, false);
  assert.deepEqual(f.describe('note-id'), result.programs[0]);
  await assert.rejects(f.invoke('programs:close', { id: 'shell-id' }), /não permite/u);
  await assert.rejects(f.invoke('programs:inspect', { id: 'browser-id' }), /não permite/u);
  await assert.rejects(f.invoke('programs:close', { id: 'ab12' }), /Atualize/u);
  assert.deepEqual(f.invoked, []);
});

test('programs use current window identities and return only allowed UI Automation roles', async () => {
  const f = fixture();
  const result = await f.invoke('programs:inspect', { id: 'note-id', includeNames: true, target: 500 });
  assert.deepEqual(result, { id: 'note-id', title: 'notepad', app: 'notepad', truncated: true,
    structure: [{ role: 'Janela', depth: 0 }, { role: 'Botão', depth: 1 }] });
  const identity = { handle: 'ab12', pid: 701, thread: 902, started: '12345678',
    className: 'Notepad', title: 'arquivo particular.txt', ownerPid: 900 };
  assert.deepEqual(f.invoked[0], ['programs-inspect', identity]);
  assert.deepEqual(await f.invoke('programs:close', { id: 'note-id', pid: 123, force: true }), { ok: true, id: 'note-id' });
  assert.deepEqual(f.invoked[1], ['programs-close', identity]);
  f.setNativeError('unavailable');
  await assert.rejects(f.invoke('programs:close', { id: 'note-id' }), /janela mudou/u);
  f.setNativeError('ineligible');
  await assert.rejects(f.invoke('programs:inspect', { id: 'note-id' }), /não é compatível/u);
});

test('program settings open only fixed Windows destinations and report non-Windows support honestly', async () => {
  const f = fixture();
  assert.deepEqual(await f.invoke('programs:settings', { section: 'installed-apps' }), { ok: true, section: 'installed-apps' });
  await f.invoke('programs:settings', { section: 'store' });
  await f.invoke('programs:settings', { section: 'file-explorer' });
  await assert.rejects(f.invoke('programs:settings', { section: 'https://example.test' }), /página de configuração/u);
  assert.deepEqual(f.opened, ['ms-settings:appsfeatures', 'ms-windows-store://home', 'explorer']);
  const disabled = createProgramTools({ supported: false });
  assert.deepEqual(await disabled.invoke('programs:list'), { supported: false, programs: [] });
  await assert.rejects(disabled.invoke('programs:settings', { section: 'about' }), /disponíveis no Windows/u);
});
