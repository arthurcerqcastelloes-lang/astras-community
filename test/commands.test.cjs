const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createCommands } = require('../desktop/commands.cjs');

function setup() {
  const calls = [];
  let value = 40;
  let muted = false;
  const run = createCommands({
    async invoke(action, args) {
      calls.push([action, args]);
      switch (action) {
        case 'apps:list': return { apps: [{ id: 'calculator', name: 'Calculadora' }] };
        case 'shortcuts:list': return { supported: true, shortcuts: [{ id: 'opaque-a', name: 'Discord', target: 'Discord.exe' }] };
        case 'windows:list': return { supported: true, windows: [
          { id: 'window-1', title: 'anotação — Bloco de Notas', app: 'notepad' },
          { id: 'window-2', title: 'pauta — Bloco de Notas', app: 'notepad' },
        ] };
        case 'games:list': return { games: [{ id: 'game-9', name: 'Portal 2' }] };
        case 'audio:get': return { value, muted };
        case 'audio:set': value = args.value; break;
        case 'audio:key':
          if (args.key === 'mute') muted = !muted;
          else value += args.key === 'up' ? 2 : -2;
          break;
        default: return {};
      }
    },
    async openFolder(folder) { calls.push(['folder', folder]); },
  });
  return { calls, run };
}

test('resolves explicit app, folder, shortcut and game commands without trusting free text as an ID', async () => {
  const { calls, run } = setup();
  assert.equal((await run('Astras, abra a calculadora.')).text, 'Abri Calculadora.');
  assert.equal((await run('Abra Documentos')).text, 'Abri Documentos.');
  assert.equal((await run('Por favor, abra meu atalho Discord')).text, 'Abri o atalho Discord.');
  assert.equal((await run('Abra o jogo Portal 2')).ok, true);
  await run('Abra C:\\Windows\\System32\\cmd.exe');
  assert.deepEqual(calls.filter(([name]) => ['apps:open', 'folder', 'shortcuts:open', 'games:launch'].includes(name)), [
    ['apps:open', { id: 'calculator' }], ['folder', 'documents'], ['shortcuts:open', { id: 'opaque-a' }], ['games:launch', { id: 'game-9' }],
  ]);
});

test('bounded volume and native arrangement accept everyday Portuguese forms', async () => {
  const { calls, run } = setup();
  assert.equal((await run('Ajuste o volume para 35 por cento.')).text, 'O volume está em 35%.');
  assert.equal((await run('abaixe o volume')).text, 'O volume está em 33%.');
  await run('silencie o volume');
  await run('silencie o volume');
  assert.equal((await run('qual é o volume?')).text, 'O áudio está no mudo. O nível é 33%.');
  assert.deepEqual(calls.filter(([, args]) => args.key === 'mute'), [['audio:key', { key: 'mute' }]]);
  assert.equal((await run('volume 120')).ok, false);
  assert.equal((await run('Organize as janelas em cascata')).ok, true);
  assert.deepEqual(calls.at(-1), ['windows:arrange', { mode: 'cascade' }]);
});

test('specific windows use an enumerated ID and ambiguity stays local', async () => {
  const { calls, run } = setup();
  assert.equal((await run('Minimize a janela do Bloco de Notas')).ok, false);
  assert.equal((await run('Maximize a janela da pauta')).ok, true);
  assert.deepEqual(calls.at(-1), ['windows:control', { id: 'window-2', operation: 'maximize' }]);
  assert.deepEqual(await run('explique como funciona o agente'), { handled: false });
});

test('native denial stays handled and cannot fall through to chat', async () => {
  const run = createCommands({
    async invoke(action) {
      if (action === 'shortcuts:list') return { supported: true, shortcuts: [{ id: 'approved-id', name: 'Fotos' }] };
      throw new Error('Ação cancelada.');
    },
  });
  assert.deepEqual(await run('Abra meu atalho Fotos'), { handled: true, ok: false, text: 'Ação cancelada.' });
});

test('Users can greet Astras and download Python without launching it', async () => {
  const calls = [];
  const run = createCommands({ downloadPython: async install => {
    calls.push(install);
    return 'Verificado.';
  } });
  assert.equal((await run('ola Astras, baixe o python no meu pc')).ok, true);
  assert.equal((await run('Olá, Astras! Você pode instalar o Python para mim?')).ok, true);
  assert.equal((await run('Como baixar o Python?')).handled, false);
  assert.equal((await run('Não instale o Python')).handled, false);
  assert.equal((await run('Baixe o Python e apague meus arquivos')).handled, false);
  assert.deepEqual(calls, [false, true]);
});

test('Python download stops on cancellation, tampered data or emergency', async () => {
  const { createPythonDownload } = require('../desktop/python-download.cjs');
  const controller = new AbortController();
  let approve = false;
  let attempts = 0;
  const download = createPythonDownload({
    downloads: __dirname,
    confirm: async () => approve,
    permissions: { signal: () => controller.signal, assertActive() {}, requireCapability() {} },
    request: async () => { attempts++; return new Response('invalid'); },
  });
  assert.match(await download(false), /cancelado/);
  approve = true;
  await assert.rejects(download(true), /integridade/);
  controller.abort();
  await assert.rejects(download(false), /abort/i);
  assert.equal(attempts, 1);
});
