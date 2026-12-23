const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createSystem, parsePower, parseNvidia, recognizeForegroundGame } = require('../desktop/system.cjs');
const { parseVdf } = require('../desktop/windows/games.cjs');

async function fixture(t) {
  const storage = await fs.mkdtemp(path.join(os.tmpdir(), 'astras-test-'));
  t.after(() => fs.rm(storage, { recursive: true, force: true }));
  const calls = [];
  const system = createSystem({
    dataDir: storage,
    shell: { async openExternal(uri) { calls.push(uri); } },
  });
  return { storage, calls, invoke: system.invoke, runningGame: system.runningGame, foregroundGame: system.foregroundGame };
}

test('Steam VDF supports library and app data, escaping and arbitrary keys safely', () => {
  const source = String.raw`// comment
  "libraryfolders" {
    "0" "D:\\Steam"
    "1" { "path" "E:\\Jogos Steam" "label" "Disco \"Jogos\"" }
    "__proto__" { "is_safe" "yes" }
  }`;
  const { libraryfolders } = parseVdf(source);
  assert.equal(libraryfolders[0], String.raw`D:\Steam`);
  assert.equal(libraryfolders[1].path, String.raw`E:\Jogos Steam`);
  assert.equal(libraryfolders[1].label, 'Disco "Jogos"');
  assert.equal(Object.getPrototypeOf(libraryfolders), null);
  assert.equal(libraryfolders.__proto__.is_safe, 'yes');
  assert.throws(() => parseVdf('"data" { "id"'));
});

test('power profile parser retains localized names and identifies current scheme', () => {
  const output = `Esquemas de Energia Existentes
GUID do Esquema de Energia: 381b4222-f694-41f0-9685-ff5bb260df2e  (Equilibrado) *
GUID do Esquema de Energia: 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c  (Alto desempenho)
`;
  assert.deepEqual(parsePower(output), [
    { id: '381b4222-f694-41f0-9685-ff5bb260df2e', name: 'Equilibrado', active: true },
    { id: '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c', name: 'Alto desempenho', active: false },
  ]);
});

test('NVIDIA readings preserve unavailable fields and express VRAM in bytes', () => {
  const reading = parseNvidia('NVIDIA GeForce GTX 1660 SUPER, 3, 311, 6144, 42, [N/A], 576.02\n');
  assert.deepEqual(reading, [{
    name: 'NVIDIA GeForce GTX 1660 SUPER', usage: 3, memoryUsed: 311 * 1024 * 1024,
    memoryTotal: 6144 * 1024 * 1024, temperature: 42, power: null, driver: '576.02',
  }]);
});

test('file actions keep user data scoped and refuse overwrites and reserved names', async (t) => {
  const { storage, invoke } = await fixture(t);
  const allowed = path.join(storage, 'allowed');
  const outside = path.join(storage, 'outside');
  await fs.mkdir(allowed);
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'secret.txt'), 'segredo');
  const linked = await fs.symlink(outside, path.join(allowed, 'linked'), 'junction').then(() => true, () => false);
  const { path: subfolder } = await invoke('files:mkdir', { directory: allowed, name: 'Documentos' });
  await invoke('files:write', { directory: subfolder, name: 'relatório.txt', content: 'Resumo' });
  await assert.rejects(invoke('files:write', { directory: subfolder, name: 'relatório.txt', content: 'Novo' }), { code: 'EEXIST' });
  await assert.rejects(invoke('files:write', { directory: allowed, name: '../outside.txt', content: 'Novo' }));
  await assert.rejects(invoke('files:write', { directory: allowed, name: 'COm¹.txt', content: 'Novo' }));
  if (linked) {
    const result = await invoke('files:search', { directory: allowed, query: 'secret' });
    assert.deepEqual(result.results, []);
  }
  const { results } = await invoke('files:search', { directory: allowed, query: 'RELATÓRIO' });
  assert.equal(results.length, 1);
  assert.equal(results[0].relativePath, path.join('Documentos', 'relatório.txt'));
  const result = await invoke('files:rename', { directory: subfolder, oldName: 'relatório.txt', newName: 'arquivo.txt' });
  assert.equal(await fs.readFile(result.path, 'utf8'), 'Resumo');
  await assert.rejects(fs.stat(path.join(subfolder, 'relatório.txt')), { code: 'ENOENT' });
});

test('system service starts and restricts external service launches to known endpoints', async (t) => {
  const { calls, invoke, runningGame, foregroundGame } = await fixture(t);
  const capabilities = await invoke('capabilities');
  assert.equal(capabilities.platform, process.platform);
  assert.equal(capabilities.nativeWindows, process.platform === 'win32');
  assert.equal(capabilities.features.telemetry, true);
  assert.ok((await invoke('apps:list')).apps.some(app => app.id === 'youtube'));
  await invoke('apps:open', { id: 'youtube', uri: 'https://invalid.example/' });
  await assert.rejects(invoke('unexpected', {}));
  assert.deepEqual(calls, ['https://www.youtube.com/']);
  if (process.platform !== 'win32') {
    assert.equal(await runningGame(), null);
    assert.equal(await foregroundGame(), null);
    assert.deepEqual((await invoke('games:list')).games, []);
    await assert.rejects(invoke('audio:get'), /disponível no Windows/u);
    await assert.rejects(invoke('power:list'), /disponível no Windows/u);
  }
  const sample = await invoke('telemetry');
  assert.ok(sample.cpu.threads > 0);
  assert.ok(sample.memory.total > 0);
  assert.equal((await invoke('performance:history')).samples.length, 1);
  const report = await invoke('diagnostics');
  assert.ok(Array.isArray(report.processes));
  assert.ok(report.recommendations.length);
  assert.ok(Array.isArray((await invoke('diagnostics:network')).interfaces));
});

test('temporary-file quarantine is age-limited, skips links and restores without overwrites', async (t) => {
  const { storage } = await fixture(t);
  const { createTemporaryFiles } = require('../desktop/windows/temporary.cjs');
  const temp = path.join(storage, 'Temp');
  const dataDir = path.join(storage, 'application');
  const now = Date.now() + 8 * 86400 * 1000;
  const temporary = createTemporaryFiles({ tempDirectory: temp, dataDir, now: () => now });
  await fs.mkdir(temp);
  const first = path.join(temp, 'old-cache.tmp');
  const second = path.join(temp, 'old-thumbnail.tmp');
  const recent = path.join(temp, 'recent.tmp');
  await fs.writeFile(first, 'old');
  await fs.writeFile(second, 'thumb');
  await fs.writeFile(recent, 'new');
  await fs.utimes(recent, new Date(now), new Date(now));
  await fs.symlink(first, path.join(temp, 'linked.tmp')).catch(() => {});
  assert.deepEqual((await temporary.invoke('temp:list')).files.map(file => file.name),
    ['old-thumbnail.tmp', 'old-cache.tmp']);

  const one = await temporary.invoke('temp:quarantine', { names: ['old-cache.tmp', 'recent.tmp'] });
  assert.deepEqual(one.moved, ['old-cache.tmp']);
  assert.deepEqual(one.skipped, ['recent.tmp']);
  assert.equal(one.totalBytes, 3);
  assert.equal((await temporary.invoke('temp:list')).batches[0].files, 1);
  await assert.rejects(fs.stat(first), { code: 'ENOENT' });

  await fs.writeFile(first, 'replacement');
  const conflict = await temporary.invoke('temp:restore', { id: one.id });
  assert.deepEqual(conflict.skipped, ['old-cache.tmp']);
  assert.equal(await fs.readFile(first, 'utf8'), 'replacement');
  await fs.rm(first);
  const restored = await temporary.invoke('temp:restore', { id: one.id });
  assert.deepEqual(restored.restored, ['old-cache.tmp']);
  assert.equal(await fs.readFile(first, 'utf8'), 'old');

  const two = await temporary.invoke('temp:quarantine', { names: ['old-thumbnail.tmp'] });
  const purged = await temporary.invoke('temp:purge', { id: two.id });
  assert.equal(purged.purged, 1);
  assert.equal(purged.totalBytes, 5);
  assert.deepEqual((await temporary.invoke('temp:list')).batches, []);
  await assert.rejects(fs.stat(second), { code: 'ENOENT' });
  await assert.rejects(temporary.invoke('temp:purge', { id: '../../other' }), /Selecione um lote/u);
});

const recognize = (games, foreground, owner = 1) => recognizeForegroundGame(games, foreground, owner);

test('mascot auto-hide identifies only a foreground executable from the game catalog', () => {
  const games = [
    { name: 'Órbita', launcher: 'steam', nativeId: '101', installDirectory: String.raw`D:\Steam\steamapps\common\Orbita` },
    { name: 'Aventura', launcher: 'manual', executable: String.raw`C:\Jogos\Adventure\Aventura.exe` },
    { name: 'Editor VR', launcher: 'epic', executable: String.raw`C:\Jogos\EditorVR\EditorVR.exe`,
      installDirectory: String.raw`C:\Jogos\EditorVR` },
  ];
  const shell = { pid: 20, executable: String.raw`C:\Windows\explorer.exe` };
  assert.equal(recognize(games, shell), null);
  assert.equal(recognize(games, { pid: 42, executable: null, steamNames: new Set(['101']) }), null);
  assert.equal(recognize(games, null), null);
  assert.equal(recognize(games, {
    pid: 52, executable: String.raw`D:\STEAM\steamapps\common\Orbita\Win64\orbita.exe`,
  }), 'Órbita');
  assert.equal(recognize(games, {
    pid: 52, executable: String.raw`D:\Steam\steamapps\common\OrbitaPlus\orbita.exe`,
  }), null);
  assert.equal(recognize(games, {
    pid: 54, executable: String.raw`D:\Steam\steamapps\common\Orbita\steam.exe`,
  }), null);
  assert.equal(recognize(games, {
    pid: 55, executable: String.raw`C:\Jogos\Adventure\Aventura.exe`,
  }), 'Aventura');
  assert.equal(recognize(games, {
    pid: 55, executable: String.raw`C:\Jogos\Adventure\helper.exe`,
  }), null);
  assert.equal(recognize(games, {
    pid: 55, executable: String.raw`C:\Jogos\Adventure\Aventura.exe`,
  }, 55), null);
  assert.equal(recognize(games, {
    pid: 56, executable: String.raw`C:\Jogos\EditorVR\BugReporter.exe`,
  }), null);
});

test('mascot auto-hide rejects ambiguous and overly broad game installation roots', () => {
  const broad = { name: 'Coleção', launcher: 'gog', installDirectory: 'D:\\' };
  const first = { name: 'Primeiro', launcher: 'epic', installDirectory: String.raw`D:\Jogos\Colecao` };
  const second = { name: 'Segundo', launcher: 'ea', installDirectory: first.installDirectory };
  const third = { name: 'Terceiro', launcher: 'xbox', installDirectory: String.raw`D:\Jogos\Colecao\Terceiro` };
  assert.equal(recognize([broad], {
    pid: 31, executable: String.raw`D:\Utilitarios\editor.exe`,
  }), null);
  assert.equal(recognize([first, second], {
    pid: 32, executable: String.raw`D:\Jogos\Colecao\game.exe`,
  }), null);
  assert.equal(recognize([first, second, third], {
    pid: 33, executable: String.raw`D:\Jogos\Colecao\Terceiro\game.exe`,
  }), 'Terceiro');
});
