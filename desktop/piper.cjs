'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const conversionTimeout = 55_000;
const wavLimit = 32 * 1024 * 1024;
const playbackLimit = 240_000;

function installedPiper(value) {
  if (!value || !Object.entries({ enginePath: '.exe', modelPath: '.onnx', configPath: '.json' })
    .every(([field, extension]) => typeof value[field] === 'string' && path.isAbsolute(value[field])
      && !value[field].startsWith('\\\\') && path.extname(value[field]).toLowerCase() === extension)) {
    throw new Error('Configure o executável e o modelo desta voz Piper na biblioteca de vozes.');
  }
  return value;
}

function convert({ spawnProcess, voice, output, text, lengthScale, signal }) {
  return new Promise((resolve, reject) => {
    const missing = () => new Error('Não foi possível iniciar o Piper. Confira o executável e sua instalação.');
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }

    let child;
    let timeout;
    let sizePoll;
    let killTimeout;
    let failure;
    let settled = false;

    function finish(error) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      clearTimeout(killTimeout);
      clearInterval(sizePoll);
      signal.removeEventListener('abort', cancel);
      if (error) reject(error);
      else resolve();
    }

    function terminate(error) {
      if (failure || settled) return;
      failure = error;
      killTimeout = setTimeout(() => finish(error), 3000);
      killTimeout.unref?.();
      try {
        child.kill();
      } catch {
        finish(error);
      }
    }

    function cancel() {
      terminate(signal.reason);
    }

    try {
      child = spawnProcess(voice.enginePath, [
        '--model', voice.modelPath,
        '--config', voice.configPath,
        '--output_file', output,
        '--length_scale', lengthScale.toFixed(4)
      ], {
        cwd: path.dirname(voice.enginePath), shell: false, windowsHide: true,
        stdio: ['pipe', 'ignore', 'ignore']
      });
      child.once('error', () => finish(failure || missing()));
      child.once('close', code => finish(failure || (code === 0 ? null :
        new Error('O Piper falhou ao gerar o áudio. Confira se o ONNX, o JSON e o executável são compatíveis.'))));
      child.stdin.on('error', () => terminate(new Error('O Piper fechou a entrada antes de receber o texto.')));
      signal.addEventListener('abort', cancel, { once: true });
      timeout = setTimeout(() => terminate(new Error('O Piper demorou para gerar o áudio. Experimente um texto menor.')), conversionTimeout);
      timeout.unref?.();
      sizePoll = setInterval(async () => {
        const outputStat = await fs.lstat(output).catch(() => null);
        if (outputStat && (!outputStat.isFile() || outputStat.size > wavLimit)) {
          terminate(new Error('O Piper produziu um arquivo de áudio inválido ou acima do limite.'));
        }
      }, 500);
      sizePoll.unref?.();
      if (signal.aborted) cancel();
      else child.stdin.end(text.replace(/\s+/gu, ' ') + '\n', 'utf8');
    } catch {
      finish(missing());
    }
  });
}

function pcmWav(buffer) {
  const invalid = () => new Error('O Piper não produziu um WAV PCM de 16 bits compatível.');
  if (buffer.length < 44 || buffer.toString('ascii', 0, 4) !== 'RIFF'
      || buffer.toString('ascii', 8, 12) !== 'WAVE' || buffer.readUInt32LE(4) + 8 !== buffer.length) {
    throw invalid();
  }

  let format;
  let data;
  for (let offset = 12; offset + 8 <= buffer.length;) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + size;
    if (end > buffer.length) throw invalid();
    if (id === 'fmt ') {
      if (format || size < 16 || buffer.readUInt16LE(start) !== 1 || buffer.readUInt16LE(start + 14) !== 16) {
        throw invalid();
      }
      const channels = buffer.readUInt16LE(start + 2);
      const sampleRate = buffer.readUInt32LE(start + 4);
      const byteRate = buffer.readUInt32LE(start + 8);
      const align = buffer.readUInt16LE(start + 12);
      if (![1, 2].includes(channels) || sampleRate < 8000 || sampleRate > 96000 ||
          align !== channels * 2 || byteRate !== sampleRate * align) throw invalid();
      format = { start, sampleRate, align };
    } else if (id === 'data') {
      if (data || !size) throw invalid();
      data = { start, end, size };
    }
    offset = end + (size & 1);
  }
  if (!format || !data || data.size % format.align) throw invalid();
  return { format, data };
}

async function preparePlayback(output, { pitch, volume, signal }) {
  const initial = await fs.lstat(output).catch(() => null);
  if (!initial?.isFile() || initial.size < 44 || initial.size > wavLimit) {
    throw new Error('O Piper não produziu um áudio válido dentro do limite de 32 MB.');
  }
  const handle = await fs.open(output, 'r+');
  try {
    const stat = await handle.stat();
    if (initial.dev !== stat.dev || initial.ino !== stat.ino || initial.size !== stat.size) {
      throw new Error('O arquivo temporário do Piper mudou durante a conversão.');
    }
    const buffer = Buffer.alloc(stat.size);
    let read = 0;
    while (read < buffer.length) {
      signal.throwIfAborted();
      const { bytesRead } = await handle.read(buffer, read, buffer.length - read, read);
      if (!bytesRead) throw new Error('O Piper gerou um arquivo de áudio incompleto.');
      read += bytesRead;
    }
    const { format, data } = pcmWav(buffer);
    const sampleRate = Math.round(Math.min(96000, Math.max(8000, format.sampleRate * pitch)));
    const duration = Math.ceil(1000 * data.size / (sampleRate * format.align));
    if (duration > playbackLimit) throw new Error('O áudio do Piper supera quatro minutos. Envie um texto menor.');
    if (pitch !== 1 || volume !== 1) {
      buffer.writeUInt32LE(sampleRate, format.start + 4);
      buffer.writeUInt32LE(sampleRate * format.align, format.start + 8);
      if (volume !== 1) {
        for (let index = data.start; index < data.end; index += 2) {
          buffer.writeInt16LE(Math.round(buffer.readInt16LE(index) * volume), index);
        }
      }
      signal.throwIfAborted();
      let written = 0;
      while (written < buffer.length) {
        signal.throwIfAborted();
        const { bytesWritten } = await handle.write(buffer, written, buffer.length - written, written);
        if (!bytesWritten) throw new Error('Não foi possível preparar o áudio do Piper.');
        written += bytesWritten;
      }
    }
    return duration;
  } finally {
    await handle.close();
  }
}

function startPiper({ configuration, voiceId, dataDir, getPiperVoice, spawnProcess, startPlayback, onEvent }) {
  const controller = new AbortController();
  const { signal } = controller;
  let player;
  let stage;

  const result = (async () => {
    try {
      if (typeof getPiperVoice !== 'function' || !dataDir) {
        throw new Error('A biblioteca de vozes Piper está indisponível.');
      }
      const voice = installedPiper(await getPiperVoice(voiceId));
      signal.throwIfAborted();
      const scratch = path.join(dataDir, 'voice-tmp');
      await fs.mkdir(scratch, { recursive: true, mode: 0o700 });
      stage = await fs.mkdtemp(path.join(scratch, 'piper-'));
      const output = path.join(stage, 'fala.wav');
      const rate = 1 + configuration.rate / 100;
      const pitch = 1 + configuration.pitch / 100;
      const volume = configuration.volume / 100;
      const lengthScale = Math.min(4, Math.max(0.2, pitch / rate));
      await convert({ spawnProcess, voice, output, text: configuration.text, lengthScale, signal });
      const duration = await preparePlayback(output, { pitch, volume, signal });
      signal.throwIfAborted();
      player = startPlayback({ operation: 'playWave', wavePath: output }, {
        onEvent, startupTimeout: 14_000, timeout: duration + 20_000
      });
      return await player.result;
    } catch (error) {
      if (signal.aborted) return { cancelled: true };
      throw error;
    } finally {
      if (stage) {
        await fs.rm(stage, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
          .catch(error => console.error('Limpeza do áudio temporário do Piper:', error.code || 'erro de acesso'));
      }
    }
  })();

  return {
    result,
    cancel() {
      controller.abort();
      player?.cancel();
    }
  };
}

module.exports = { startPiper };
