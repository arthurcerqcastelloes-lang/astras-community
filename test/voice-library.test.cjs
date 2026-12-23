const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createVoiceLibrary, voiceAgreement, spokenGreeting } = require('../desktop/voice-library.cjs');

async function fixture(t) {
  const base = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'astras-voices-'));
  t.after(() => fs.rm(base, { force: true, recursive: true }));
  const dataDir = path.join(base, 'database');
  return { base, dataDir, library: createVoiceLibrary({ dataDir }) };
}

test('new community libraries contain no private samples', async t => {
  const { library } = await fixture(t);
  assert.deepEqual((await library.snapshot()).samples, []);
});

test('sample imports survive restart and are removed without modifying the original', async t => {
  const { base, dataDir, library } = await fixture(t);
  const source = path.join(base, 'Uma amostra.mp3');
  const bytes = Buffer.from('ID3 sample header');
  await fs.writeFile(source, bytes);
  const imported = (await library.importSample(source)).samples.at(-1);
  assert.equal(imported.imported, true);
  assert.equal(imported.name, 'Uma amostra');
  const copy = createVoiceLibrary({ dataDir });
  const preview = await copy.readSample(imported.id.slice('sample:'.length));
  assert.deepEqual(preview.bytes, bytes);
  assert.equal(preview.type, 'audio/mpeg');
  const invalid = path.join(base, 'invalid.mp3');
  await fs.writeFile(invalid, '<html>Texto</html>');
  await assert.rejects(copy.importSample(invalid), /formato/);
  await copy.remove(imported.id);
  assert.deepEqual(await fs.readFile(source), bytes);
  assert.equal(await copy.readSample(imported.id.slice('sample:'.length)), null);
});

test('Piper keeps model metadata, refuses unrelated configs and detects a replaced executable', async t => {
  const { base, dataDir, library } = await fixture(t);
  const engine = path.join(base, 'piper.exe');
  const model = path.join(base, 'voz.onnx');
  const config = path.join(base, 'voz.onnx.json');
  await fs.writeFile(engine, Buffer.from('MZ-fixture'));
  await fs.writeFile(model, Buffer.alloc(100, 42));
  await fs.writeFile(config, JSON.stringify({
    audio: { sample_rate: 22050 }, espeak: { voice: 'pt-br' }, language: { code: 'pt_BR' }, num_speakers: 1,
  }));
  await assert.rejects(library.importModel(model, path.join(base,'outro.json'), { gender:'neutral' }), /mesmo nome/);
  const added = (await library.importModel(model, config, { name: 'Voz local', gender: 'feminine' })).models[0];
  assert.equal(await library.piperVoice(added.id), null);
  assert.equal(added.locale, 'pt-BR');
  await library.configure(engine);
  const reopened = createVoiceLibrary({ dataDir });
  const installed = await reopened.piperVoice(added.id);
  assert.equal(installed.gender, 'feminine');
  assert.equal(installed.enginePath, engine);
  assert.deepEqual(await fs.readFile(installed.modelPath), await fs.readFile(model));
  assert.equal(reopened.modelGender(added.id), 'feminine');
  await fs.rename(engine, path.join(base, 'piper-original.exe'));
  await fs.writeFile(engine, Buffer.from('MZ-replaced'));
  assert.equal((await reopened.snapshot()).piperConfigured, false);
  assert.equal(await reopened.piperVoice(added.id), null);
});

test('the selected voice agreement changes the mascot’s self-reference only', () => {
  assert.equal(voiceAgreement('auto', 'female'), 'feminine');
  assert.equal(voiceAgreement('auto', 'male'), 'masculine');
  assert.equal(voiceAgreement('neutral', 'female'), 'neutral');
  assert.match(spokenGreeting('feminine', 'Lia'), /Oi, Lia! Sou a Astras. Estou pronta/);
  assert.match(spokenGreeting('masculine'), /Sou o Astras. Estou pronto/);
  assert.match(spokenGreeting('neutral'), /Aqui é Astras/);
});
