'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const fs = require('node:fs');
const files = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createVoice, wakeMatch } = require('../desktop/voice.cjs');

function simulatedService(onConfiguration) {
  return (executable, argument, options) => {
    assert.match(executable, /powershell.exe$/iu);
    assert.ok(argument.includes('-EncodedCommand'));
    assert.ok(!argument.includes('-ExecutionPolicy'));
    assert.equal(options.windowsHide, true);
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => {
      child.stdout.end();
      child.emit('close');
    };
    let config = '';
    child.stdin.on('data', (data) => { config += data; });
    child.stdin.on('end', () => {
      const send = (message) => child.stdout.write(`${JSON.stringify(message)}\n`);
      onConfiguration(JSON.parse(config), send, child);
    });
    return child;
  };
}

test('palavra de ativação aceita frase após pausa curta e respeita limites de palavra', () => {
  const config = { requireWakeWord: true, wakeWord: 'Astras' };
  const activation = wakeMatch('Astras!', config);
  assert.equal(activation.text, '');
  assert.ok(activation.wakeUntil > Date.now());
  assert.equal(wakeMatch('Mostre meu relógio', config, activation.wakeUntil).text, 'Mostre meu relógio');
  assert.equal(wakeMatch('OLÁ ASTRAS, modo gamer', config).text, 'modo gamer');
  assert.equal(wakeMatch('xAstras não reconhece', config).text, '');
  assert.equal(wakeMatch('Olá A.B, fale', { ...config, wakeWord: 'A.B' }).text, 'fale');
  assert.equal(wakeMatch('Olá A-B, fale', { ...config, wakeWord: 'A.B' }).text, '');
});

test('voz nativa relata disponibilidade e transmite somente comando reconhecido', async () => {
  const events = [];
  const spawnProcess = simulatedService((configuration, send, child) => {
    if (configuration.operation === 'list') {
      send({ type: 'result', voices: [{ id: 'Maria', lang: 'pt-BR', gender: 'female' }], locales: ['pt-BR'] });
      child.kill();
      return;
    }
    assert.equal(configuration.operation, 'listen');
    assert.equal(configuration.locale, 'pt-BR');
    send({ type: 'state', state: 'listening' });
    send({ type: 'transcript', text: 'ignorável' });
    send({ type: 'transcript', text: 'Astras' });
    send({ type: 'transcript', text: 'Mudar volume' });
  });
  const voice = createVoice({ platform: 'win32', spawnProcess, send: (...data) => events.push(data) });
  const capabilities = await voice.invoke('voice:list');
  assert.deepEqual(capabilities.locales, ['pt-BR']);
  assert.equal(capabilities.recognition, true);
  assert.equal(capabilities.voices[0].gender, 'female');
  await voice.invoke('voice:listen', { continuous: false, requireWakeWord: true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, [
    ['voice:state', 'listening'], ['voice:transcript', 'Mudar volume'], ['voice:state', 'idle']
  ]);
  voice.dispose();
});

test('voz nativa no Linux apenas informa indisponibilidade', async () => {
  const voice = createVoice({ platform: 'linux', spawnProcess: () => assert.fail('não deve executar') });
  assert.equal((await voice.invoke('voice:list')).available, false);
  await assert.rejects(voice.invoke('voice:speak', { text: 'Olá' }), /Windows/u);
});

test('saudação aguarda o início da fala e usa alternativa nativa para uma voz do navegador', async () => {
  const events = [];
  const spawnProcess = simulatedService((configuration, send, child) => {
    assert.equal(configuration.operation, 'speak');
    assert.equal(configuration.text, 'Olá, eu sou o Astras.');
    assert.equal(configuration.voiceId, '');
    assert.equal(configuration.rate, 0);
    assert.equal(configuration.pitch, 0);
    send({ type: 'state', state: 'speaking' });
    send({ type: 'result' });
    child.kill();
  });
  const voice = createVoice({ platform: 'win32', spawnProcess, send: (...data) => events.push(data) });
  const result = await voice.invoke('voice:speak', {
    text: 'Olá, eu sou o Astras.', voiceId: 'browser:outra-voz', waitForStart: true
  });
  assert.deepEqual(result, { ok: true, state: 'speaking' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, [['voice:state', 'speaking'], ['voice:state', 'idle']]);
  voice.dispose();
});

test('escuta avulsa não permanece ligada e relata falhas de início ao solicitante', async () => {
  const events = [];
  const spawnProcess = simulatedService((configuration, send, child) => {
    assert.equal(configuration.operation, 'listen');
    assert.equal(configuration.continuous, false);
    send({ type: 'error', code: 'language' });
    child.kill();
  });
  const voice = createVoice({ platform: 'win32', spawnProcess, send: (...data) => events.push(data) });
  await assert.rejects(voice.invoke('voice:listen', { waitForStart: true }), /reconhecimento de fala pt-BR/u);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, [['voice:state', 'idle']]);
  voice.dispose();
});

test('parar a voz durante a inicialização libera o solicitante', async () => {
  const voice = createVoice({ platform: 'win32', spawnProcess: simulatedService(() => {}) });
  const listening = voice.invoke('voice:listen', { waitForStart: true });
  await voice.invoke('voice:stop');
  assert.deepEqual(await listening, { ok: false, cancelled: true });
  voice.dispose();
});

const piperId = 'piper:cf4de3c2-85ba-4662-8952-67913007b653';

function wav(sample = 20_000) {
  const result = Buffer.alloc(46);
  result.write('RIFF');
  result.writeUInt32LE(result.length - 8, 4);
  result.write('WAVEfmt ', 8);
  result.writeUInt32LE(16, 16);
  result.writeUInt16LE(1, 20);
  result.writeUInt16LE(1, 22);
  result.writeUInt32LE(22_050, 24);
  result.writeUInt32LE(44_100, 28);
  result.writeUInt16LE(2, 32);
  result.writeUInt16LE(16, 34);
  result.write('data', 36);
  result.writeUInt32LE(2, 40);
  result.writeInt16LE(sample, 44);
  return result;
}

async function piperFixture(context) {
  const dataDir = await files.mkdtemp(path.join(os.tmpdir(), 'astras-piper-test-'));
  context.after(() => files.rm(dataDir, { recursive: true, force: true }));
  const registered = {
    enginePath: path.join(dataDir, 'piper.exe'),
    modelPath: path.join(dataDir, 'modelo reconhecido.onnx'),
    configPath: path.join(dataDir, 'modelo reconhecido.onnx.json')
  };
  const getPiperVoice = id => id === piperId ? registered : null;
  return { dataDir, registered, getPiperVoice };
}

function mockPiper(command) {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.kill = () => child.emit('close', null);
  let text = '';
  child.stdin.on('data', data => { text += data; });
  child.stdin.on('end', () => command(text, child));
  return child;
}

test('voz Piper converte com caminhos da biblioteca e toca o WAV pelo dispositivo nativo', async context => {
  const { dataDir, registered, getPiperVoice } = await piperFixture(context);
  const jobDone = Promise.withResolvers();
  const events = [];
  let audioPath;
  const native = simulatedService((configuration, send, child) => {
    assert.equal(configuration.operation, 'playWave');
    assert.equal(configuration.wavePath, audioPath);
    const audio = fs.readFileSync(audioPath);
    assert.equal(audio.readUInt32LE(24), 33_075);
    assert.equal(audio.readInt16LE(44), 10_000);
    assert.equal(configuration.text, undefined);
    send({ type: 'state', state: 'speaking' });
    send({ type: 'result' });
    child.kill();
  });
  const voice = createVoice({
    platform: 'win32', dataDir, getPiperVoice,
    send(...event) {
      events.push(event);
      if (event[1] === 'idle') jobDone.resolve();
    },
    spawnProcess(executable, args, options) {
      if (executable !== registered.enginePath) return native(executable, args, options);
      assert.equal(options.shell, false);
      assert.equal(options.cwd, dataDir);
      assert.deepEqual(args.slice(0, 4), ['--model', registered.modelPath, '--config', registered.configPath]);
      assert.equal(args[4], '--output_file');
      audioPath = args[5];
      assert.equal(path.basename(audioPath), 'fala.wav');
      assert.deepEqual(args.slice(6), ['--length_scale', '0.7500']);
      return mockPiper((text, child) => {
        assert.equal(text, 'Olá, sou o Astras. Outro trecho.\n');
        fs.writeFileSync(audioPath, wav());
        child.emit('close', 0);
      });
    }
  });
  assert.deepEqual(await voice.invoke('voice:speak', {
    voiceId: piperId, waitForStart: true, text: 'Olá, sou o Astras.\nOutro trecho.',
    rate: 2, pitch: 1.5, volume: 0.5, enginePath: 'caminho-ignorado.exe'
  }), { ok: true, state: 'speaking' });
  await jobDone.promise;
  assert.deepEqual(events, [['voice:state', 'speaking'], ['voice:state', 'idle']]);
  assert.deepEqual(await files.readdir(path.join(dataDir, 'voice-tmp')), []);
  voice.dispose();
});

test('cancelar voz Piper mata a conversão, remove os temporários e evita reprodução', async context => {
  const { dataDir, registered, getPiperVoice } = await piperFixture(context);
  const begun = Promise.withResolvers();
  let killed = 0;
  const voice = createVoice({
    platform: 'win32', dataDir, getPiperVoice,
    spawnProcess(executable) {
      assert.equal(executable, registered.enginePath);
      return mockPiper((_text, child) => {
        const previous = child.kill;
        child.kill = () => { killed += 1; previous(); };
        begun.resolve();
      });
    }
  });
  const reading = voice.invoke('voice:speak', { voiceId: piperId, waitForStart: true, text: 'Olá' });
  await begun.promise;
  await voice.invoke('voice:stop');
  assert.deepEqual(await reading, { ok: false, cancelled: true });
  assert.equal(killed, 1);
  assert.deepEqual(await files.readdir(path.join(dataDir, 'voice-tmp')), []);
  voice.dispose();
});

test('voz Piper rejeita seleção ausente e WAV inválido sem recorrer a outro sintetizador', async context => {
  const { dataDir, registered, getPiperVoice } = await piperFixture(context);
  let launched = 0;
  const voice = createVoice({
    platform: 'win32', dataDir, getPiperVoice,
    spawnProcess(executable, args) {
      launched += 1;
      assert.equal(executable, registered.enginePath);
      return mockPiper((_text, child) => {
        fs.writeFileSync(args[5], Buffer.alloc(46));
        child.emit('close', 0);
      });
    }
  });
  await assert.rejects(voice.invoke('voice:speak', { voiceId: 'piper:ausente', text: 'Olá', waitForStart: true }),
    /Configure o executável/u);
  assert.equal(launched, 0);
  await assert.rejects(voice.invoke('voice:speak', { voiceId: piperId, text: 'Olá', waitForStart: true }), /WAV PCM/u);
  assert.equal(launched, 1);
  assert.deepEqual(await files.readdir(path.join(dataDir, 'voice-tmp')), []);
  voice.dispose();
});
