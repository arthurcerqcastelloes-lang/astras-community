const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const bundledSamples = [];

const genders = new Set(['feminine', 'masculine', 'neutral']);
const sampleTypes = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg' };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const sampleLimit = 16 * 1024 * 1024;
const modelLimit = 256 * 1024 * 1024;
const configLimit = 1024 * 1024;

function displayName(value, fallback) {
  const cleaned = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : '';
  return (cleaned || fallback).slice(0, 75);
}

async function regularFile(filename, maximum) {
  if (typeof filename !== 'string' || !path.isAbsolute(filename) || filename.startsWith('\\\\')) {
    throw new Error('Selecione um arquivo local pelo seletor do sistema.');
  }
  const location = await fsp.realpath(filename);
  if (path.relative(location, path.resolve(filename))) throw new Error('Selecione um arquivo regular.');
  const stat = await fsp.lstat(location, { bigint: true });
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1n || stat.size <= 0n || stat.size > BigInt(maximum)) {
    throw new Error('O arquivo não é regular ou ultrapassa o limite de importação.');
  }
  return { location, device: String(stat.dev), inode: String(stat.ino), size: Number(stat.size),
    modified: String(stat.mtimeNs), changed: String(stat.ctimeNs) };
}

function sameFile(before, after) {
  return before.device === after.device && before.inode === after.inode && before.size === after.size
    && before.modified === after.modified && before.changed === after.changed;
}

function legalAudio(extension, bytes) {
  if (extension === '.mp3') return bytes.subarray(0, 3).toString() === 'ID3'
    || (bytes.length > 4 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
  if (extension === '.wav') return bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WAVE';
  return extension === '.ogg' && bytes.subarray(0, 4).toString() === 'OggS';
}

function readModelConfig(bytes) {
  let config;
  try { config = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')); }
  catch { throw new Error('Escolha o JSON de configuração que acompanha o modelo Piper.'); }
  const sampleRate = config?.audio?.sample_rate;
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 96000 ||
    !Number.isInteger(config.num_speakers) || config.num_speakers < 1 || config.num_speakers > 10000 ||
    typeof config.espeak?.voice !== 'string' || !config.espeak.voice.trim()) {
    throw new Error('A configuração selecionada não descreve uma voz Piper.');
  }
  const source = config.language?.code || config.espeak.voice;
  if (!/^[a-z]{2,8}(?:[-_][a-zA-Z0-9]{2,8}){0,3}$/i.test(source)) return 'pt-BR';
  try { return Intl.getCanonicalLocales(source.replaceAll('_', '-'))[0]; }
  catch { return 'pt-BR'; }
}

function createVoiceLibrary({ dataDir }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const register = path.join(dataDir, 'voice-library.json');
  const assets = path.join(dataDir, 'voice-library');
  let state = { version: 1, piper: null, samples: [], models: [] };
  try {
    const data = JSON.parse(fs.readFileSync(register, 'utf8'));
    if (data.version !== 1 || !Array.isArray(data.samples) || !Array.isArray(data.models)) throw new Error('Formato inesperado');
    state = {
      version: 1, piper: data.piper,
      samples: data.samples.filter(item => item && uuid.test(item.id) && Object.hasOwn(sampleTypes, item.extension)),
      models: data.models.filter(item => item && uuid.test(item.id) && genders.has(item.gender)),
    };
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('A biblioteca local de vozes não pôde ser lida.');
  }

  const samplePath = item => path.join(assets, item.id, 'sample' + item.extension);
  const modelDir = item => path.join(assets, item.id);
  const modelById = id => state.models.find(item => 'piper:' + item.id === id);

  function save(next) {
    const temporary = register + '.' + randomUUID() + '.tmp';
    try {
      fs.writeFileSync(temporary, JSON.stringify(next, null, 2), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, register);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
    state = next;
  }

  async function engine() {
    if (!state.piper?.location || path.basename(state.piper.location).toLowerCase() !== 'piper.exe') return null;
    try {
      const actual = await regularFile(state.piper.location, 96 * 1024 * 1024);
      return sameFile(actual, state.piper) ? actual.location : null;
    } catch { return null; }
  }

  function modelMetadata(item) {
    return { id: 'piper:' + item.id, name: item.name, gender: item.gender, locale: item.locale };
  }

  async function snapshot() {
    return {
      samples: [...bundledSamples, ...state.samples.map(item => ({
        id: 'sample:' + item.id, name: item.name, description: 'Amostra importada', imported: true,
        url: 'astras://app/voice-preview/' + item.id,
      }))],
      models: state.models.map(modelMetadata), piperConfigured: Boolean(await engine()),
    };
  }

  async function configure(filename) {
    if (path.basename(filename || '').toLowerCase() !== 'piper.exe') {
      throw new Error('Selecione o executável piper.exe da instalação do Piper.');
    }
    const candidate = await regularFile(filename, 96 * 1024 * 1024);
    const handle = await fsp.open(candidate.location, 'r');
    try {
      const magic = Buffer.alloc(2);
      await handle.read(magic, 0, 2, 0);
      if (magic.toString() !== 'MZ') throw new Error('O arquivo não é um executável do Windows.');
    } finally { await handle.close(); }
    if (!sameFile(candidate, await regularFile(candidate.location, 96 * 1024 * 1024))) {
      throw new Error('O executável mudou. Selecione a instalação novamente.');
    }
    save({ ...state, piper: candidate });
    return snapshot();
  }

  async function importSample(filename) {
    if (state.samples.length >= 32) throw new Error('Remova uma amostra antes de importar outra.');
    const extension = path.extname(filename).toLowerCase();
    if (!Object.hasOwn(sampleTypes, extension)) throw new Error('Escolha uma amostra MP3, WAV ou OGG.');
    const source = await regularFile(filename, sampleLimit);
    const audio = await fsp.readFile(source.location);
    if (!sameFile(source, await regularFile(source.location, sampleLimit)) || !legalAudio(extension, audio)) {
      throw new Error('A amostra não corresponde ao formato selecionado ou foi alterada durante a importação.');
    }
    const entry = { id: randomUUID(), extension, name: displayName(path.basename(filename, path.extname(filename)), 'Amostra') };
    const folder = modelDir(entry);
    try {
      await fsp.mkdir(folder, { recursive: true, mode: 0o700 });
      await fsp.writeFile(samplePath(entry), audio, { mode: 0o600, flag: 'wx' });
      save({ ...state, samples: [...state.samples, entry] });
    } catch (error) {
      await fsp.rm(folder, { force: true, recursive: true }).catch(() => {});
      throw error;
    }
    return snapshot();
  }

  async function importModel(filename, configFilename, payload = {}) {
    if (state.models.length >= 16) throw new Error('Remova uma voz local antes de importar outra.');
    if (path.extname(filename).toLowerCase() !== '.onnx' || path.extname(configFilename).toLowerCase() !== '.json') {
      throw new Error('Selecione um modelo .onnx e seu arquivo de configuração .json.');
    }
    if (path.basename(configFilename).toLowerCase() !== (path.basename(filename) + '.json').toLowerCase()) {
      throw new Error('Escolha o arquivo .onnx.json que tem o mesmo nome do modelo.');
    }
    if (!genders.has(payload.gender)) throw new Error('Escolha a concordância dessa voz.');
    const [model, config] = await Promise.all([
      regularFile(filename, modelLimit), regularFile(configFilename, configLimit),
    ]);
    const configBytes = await fsp.readFile(config.location);
    const locale = readModelConfig(configBytes);
    const item = { id: randomUUID(), name: displayName(payload.name, path.basename(filename, path.extname(filename))),
      gender: payload.gender, locale };
    const folder = modelDir(item);
    try {
      await fsp.mkdir(folder, { recursive: true, mode: 0o700 });
      await fsp.copyFile(model.location, path.join(folder, 'model.onnx'), fs.constants.COPYFILE_EXCL);
      await fsp.writeFile(path.join(folder, 'model.onnx.json'), configBytes, { flag: 'wx', mode: 0o600 });
      if (!sameFile(model, await regularFile(model.location, modelLimit)) ||
        !sameFile(config, await regularFile(config.location, configLimit))) {
        throw new Error('O modelo ou a configuração mudou durante a importação.');
      }
      save({ ...state, models: [...state.models, item] });
    } catch (error) {
      await fsp.rm(folder, { force: true, recursive: true }).catch(() => {});
      throw error;
    }
    return snapshot();
  }

  async function piperVoice(voiceId) {
    const item = modelById(voiceId);
    if (!item) return null;
    const enginePath = await engine();
    if (!enginePath) return null;
    try {
      const folder = modelDir(item);
      const [model, config] = await Promise.all([
        regularFile(path.join(folder, 'model.onnx'), modelLimit),
        regularFile(path.join(folder, 'model.onnx.json'), configLimit),
      ]);
      return { enginePath, modelPath: model.location, configPath: config.location, language: item.locale,
        gender: item.gender };
    } catch { return null; }
  }

  function sampleUrl(id) {
    const bundled = bundledSamples.find(item => item.id === id);
    if (bundled) return { url: bundled.url };
    const imported = state.samples.find(item => 'sample:' + item.id === id);
    if (!imported) throw new Error('Amostra de voz não encontrada.');
    return { url: 'astras://app/voice-preview/' + imported.id };
  }

  async function readSample(id) {
    const item = state.samples.find(entry => entry.id === id);
    if (!item) return null;
    const entry = await regularFile(samplePath(item), sampleLimit);
    const bytes = await fsp.readFile(entry.location);
    return legalAudio(item.extension, bytes) ? { bytes, type: sampleTypes[item.extension] } : null;
  }

  return {
    snapshot, configure, importSample, importModel, piperVoice, sampleUrl, readSample,
    modelGender: id => modelById(id)?.gender,
    async remove(id) {
      const sample = state.samples.find(item => 'sample:' + item.id === id);
      const model = modelById(id);
      const item = sample || model;
      if (!item) throw new Error('Selecione uma amostra ou uma voz importada.');
      save({ ...state, samples: state.samples.filter(entry => entry !== sample), models: state.models.filter(entry => entry !== model) });
      await fsp.rm(modelDir(item), { force: true, recursive: true }).catch(() => {});
      return snapshot();
    },
  };
}

function voiceAgreement(requested, observed) {
  if (genders.has(requested)) return requested;
  if (observed === 'female' || observed === 'feminine') return 'feminine';
  if (observed === 'male' || observed === 'masculine') return 'masculine';
  return 'neutral';
}

function spokenGreeting(agreement, name = '') {
  const hello = name ? 'Oi, ' + name + '!' : 'Oi!';
  if (agreement === 'feminine') return hello + ' Sou a Astras. Estou pronta para ajudar.';
  if (agreement === 'masculine') return hello + ' Sou o Astras. Estou pronto para ajudar.';
  return hello + ' Aqui é Astras. Como posso ajudar?';
}

module.exports = { createVoiceLibrary, voiceAgreement, spokenGreeting };
