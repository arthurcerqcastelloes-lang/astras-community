'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');
const { startPiper } = require('./piper.cjs');

const speechScript = String.raw`
$ErrorActionPreference = 'Stop'
function Emit($Value) {
  [Console]::WriteLine((ConvertTo-Json -InputObject $Value -Depth 6 -Compress))
}
try {
  [Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
  [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
  $data = ConvertFrom-Json -InputObject ([Console]::ReadLine())
  if ($data.operation -eq 'playWave') {
    $player = [System.Media.SoundPlayer]::new([string]$data.wavePath)
    try {
      $player.Load()
      Emit @{ type = 'state'; state = 'speaking' }
      $player.PlaySync()
      Emit @{ type = 'result' }
    } finally {
      $player.Dispose()
    }
    return
  }
  Add-Type -AssemblyName System.Speech
  if ($data.operation -eq 'list') {
    $synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
    try {
      $voices = @($synth.GetInstalledVoices() | Where-Object Enabled | ForEach-Object {
        @{
          id = $_.VoiceInfo.Name; name = $_.VoiceInfo.Description; lang = $_.VoiceInfo.Culture.Name; local = $true
          gender = $_.VoiceInfo.Gender.ToString().ToLowerInvariant()
        }
      })
      $locales = @([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() | ForEach-Object Culture | ForEach-Object Name | Select-Object -Unique)
      Emit @{ type = 'result'; voices = $voices; locales = $locales }
    } finally {
      $synth.Dispose()
    }
  } elseif ($data.operation -eq 'speak') {
    $synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
    try {
      $installed = @($synth.GetInstalledVoices() | Where-Object Enabled)
      $voice = $installed | Where-Object { $_.VoiceInfo.Name -eq $data.voiceId } | Select-Object -First 1
      if (-not $voice) {
        $voice = $installed | Where-Object { $_.VoiceInfo.Culture.Name -eq $data.locale } | Select-Object -First 1
      }
      if ($voice) { $synth.SelectVoice($voice.VoiceInfo.Name) }
      $synth.Volume = [int]$data.volume
      $synth.SetOutputToDefaultAudioDevice()
      Emit @{ type = 'state'; state = 'speaking' }
      if ($data.rate -eq 0 -and $data.pitch -eq 0) {
        $synth.Speak($data.text)
      } else {
        $locale = $synth.Voice.Culture.Name
        $text = [Security.SecurityElement]::Escape($data.text)
        $speechRate = if ($data.rate -eq 0) { 'default' } else { '{0:+0;-0}%' -f [int]$data.rate }
        $pitch = if ($data.pitch -eq 0) { 'default' } else { '{0:+0;-0}%' -f [int]$data.pitch }
        $ssml = '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="{0}"><prosody rate="{1}" pitch="{2}">{3}</prosody></speak>' -f $locale, $speechRate, $pitch, $text
        $synth.SpeakSsml($ssml)
      }
      Emit @{ type = 'result' }
    } finally {
      $synth.Dispose()
    }
  } elseif ($data.operation -eq 'listen') {
    $culture = [Globalization.CultureInfo]::GetCultureInfo($data.locale)
    $selected = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() | Where-Object { $_.Culture.Name -eq $culture.Name } | Select-Object -First 1
    if (-not $selected) {
      Emit @{ type = 'error'; code = 'language' }
      exit 2
    }
    $recognizer = [System.Speech.Recognition.SpeechRecognitionEngine]::new($selected)
    try {
      $recognizer.SetInputToDefaultAudioDevice()
      $recognizer.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
      $recognizer.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(650)
      $recognizer.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(1200)
      $recognizer.BabbleTimeout = [TimeSpan]::FromSeconds(7)
      Emit @{ type = 'state'; state = 'listening' }
      do {
        $result = $recognizer.Recognize([TimeSpan]::FromSeconds(4))
        if ($result -and $result.Confidence -ge 0.42) {
          Emit @{ type = 'transcript'; text = $result.Text }
        }
      } while ($data.continuous)
      Emit @{ type = 'result' }
    } finally {
      $recognizer.Dispose()
    }
  }
} catch {
  Emit @{ type = 'error'; code = 'service' }
  exit 1
}
`;

function numeric(value, fallback, low, high) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback;
}

function locale(value) {
  return typeof value === 'string' && /^[a-z]{2,3}(?:-[a-z]{2,8})?$/iu.test(value) ? value : 'pt-BR';
}

function trimVoiceText(text, limit = 12_000) {
  return typeof text === 'string' ? text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/gu, '').trim().slice(0, limit) : '';
}

function wakeMatch(transcript, config = {}, wakeUntil = 0) {
  const text = trimVoiceText(transcript, 3000);
  if (!config.requireWakeWord || Date.now() < wakeUntil) return { text, wakeUntil: 0 };
  const wake = trimVoiceText(config.wakeWord || 'Astras', 40);
  if (!wake) return { text: '', wakeUntil: 0 };
  const escape = wake.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const pattern = new RegExp(`(?:^|[\\s,.:;!?])${escape}(?=$|[\\s,.:;!?])`, 'iu');
  const match = text.match(pattern);
  if (!match) return { text: '', wakeUntil: 0 };
  const command = text.slice(match.index + match[0].length).replace(/^[\s,.:;!?-]+/u, '');
  return { text: command, wakeUntil: command ? 0 : Date.now() + 8000 };
}

function createVoice({ send, dataDir, getPiperVoice, platform = process.platform, spawnProcess = spawn } = {}) {
  const executable = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  // The static command is supplied separately from speech text and device settings, which are JSON on stdin.
  const encoded = Buffer.from(speechScript, 'utf16le').toString('base64');
  let active;
  const probes = new Set();

  function emit(channel, payload) {
    if (typeof send === 'function') send(channel, payload);
  }

  function stop() {
    if (!active) return;
    const job = active;
    active = undefined;
    job.cancel();
    emit('voice:state', 'idle');
  }

  function start(configuration, { onEvent, timeout, startupTimeout } = {}) {
    let resolveResult;
    let rejectResult;
    const result = new Promise((resolve, reject) => {
      resolveResult = resolve;
      rejectResult = reject;
    });
    let settled = false;
    let timer;
    let startupTimer;
    let child;
    let reader;

    function finish(error, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(startupTimer);
      reader?.close();
      if (error) rejectResult(error);
      else resolveResult(value);
    }

    function cancel() {
      finish(undefined, { cancelled: true });
      child?.kill();
    }

    try {
      child = spawnProcess(executable, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore']
      });
      reader = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      reader.on('line', (line) => {
        if (settled || line.length > 80_000) return;
        let data;
        try {
          data = JSON.parse(line);
        } catch {
          return;
        }
        if (data.type === 'error') {
          const message = data.code === 'language'
            ? `Instale o reconhecimento de fala ${configuration.locale} no Windows para usar a escuta local.`
            : 'O serviço de fala do Windows está indisponível. Confira a voz e o dispositivo padrão.';
          finish(new Error(message));
          return;
        }
        if (data.type === 'result') {
          finish(undefined, data);
          return;
        }
        if (data.type === 'state') clearTimeout(startupTimer);
        onEvent?.(data);
      });
      child.on('error', () => finish(new Error('Não foi possível iniciar o serviço de fala do Windows.')));
      child.stdin.on('error', () => finish(new Error('Não foi possível enviar dados ao serviço de fala do Windows.')));
      child.on('close', () => finish(new Error('O serviço de fala do Windows encerrou a operação.')));
      if (timeout) {
        timer = setTimeout(() => {
          finish(new Error('O serviço de fala do Windows demorou para iniciar ou responder.'));
          child.kill();
        }, timeout);
        timer.unref?.();
      }
      if (startupTimeout) {
        startupTimer = setTimeout(() => {
          finish(new Error('O serviço de fala do Windows não iniciou a tempo.'));
          child.kill();
        }, startupTimeout);
        startupTimer.unref?.();
      }
      child.stdin.end(`${JSON.stringify(configuration)}\n`, 'utf8');
    } catch {
      finish(new Error('Não foi possível iniciar o serviço de fala do Windows.'));
    }
    return { result, cancel };
  }

  async function list() {
    if (platform !== 'win32') {
      return { available: false, native: false, voices: [], locales: [], outputs: [], microphones: [], recognition: false };
    }
    const job = start({ operation: 'list' }, { timeout: 8500 });
    probes.add(job);
    try {
      const value = await job.result;
      return {
        available: Boolean(value.voices?.length),
        native: true,
        voices: value.voices ?? [],
        locales: value.locales ?? [],
        recognition: Boolean(value.locales?.length),
        outputs: [],
        microphones: [],
        deviceSelection: 'windows-default'
      };
    } finally {
      probes.delete(job);
    }
  }

  async function begin(operation, payload) {
    if (platform !== 'win32') throw new Error('A voz nativa requer o Windows.');
    if (operation === 'speak') {
      const text = trimVoiceText(payload.text);
      if (!text) throw new Error('Não há texto para ler.');
      payload = { ...payload, text };
    }
    stop();
    const requestedVoice = trimVoiceText(payload.voiceId, 250);
    const config = {
      operation, locale: locale(payload.locale),
      text: payload.text,
      voiceId: requestedVoice.startsWith('browser:') ? '' : requestedVoice,
      rate: Math.round((numeric(payload.rate, 1, 0.25, 3) - 1) * 100),
      pitch: Math.round((numeric(payload.pitch, 1, 0.5, 2) - 1) * 100),
      volume: Math.round(numeric(payload.volume, 1, 0, 1) * 100),
      continuous: payload.continuous === true || payload.requireWakeWord === true
    };
    let ready;
    let started = false;
    const startup = payload.waitForStart === true ? new Promise(resolve => { ready = resolve; }) : undefined;
    let wakeUntil = 0;
    function onEvent(event) {
      if (active !== job) return;
      if (event.type === 'state') {
        started = true;
        ready?.({ result: { ok: true, state: event.state } });
        emit('voice:state', event.state);
      }
      if (event.type === 'transcript') {
        const match = wakeMatch(event.text, payload, wakeUntil);
        wakeUntil = match.wakeUntil;
        const { text } = match;
        if (text) {
          emit('voice:transcript', text);
          if (payload.continuous !== true && config.continuous) stop();
        }
      }
    }
    const usePiper = operation === 'speak' && requestedVoice.startsWith('piper:');
    const job = usePiper
      ? startPiper({ configuration: config, voiceId: requestedVoice, dataDir, getPiperVoice, spawnProcess,
        startPlayback: start, onEvent })
      : start(config, { onEvent, startupTimeout: 14_000,
        timeout: operation === 'speak' ? 180_000 : payload.continuous === true ? 0 : 22_000 });
    active = job;
    void job.result.then((result) => {
      if (result.cancelled) ready?.({ result: { ok: false, cancelled: true } });
      else if (!started) ready?.({ error: new Error('O serviço de fala encerrou antes de iniciar.') });
    }, (error) => {
      ready?.({ error });
      if (active === job && (!startup || started)) emit('voice:error', error.message);
    }).finally(() => {
      if (active === job) {
        active = undefined;
        emit('voice:state', 'idle');
      }
    });
    if (startup) {
      const outcome = await startup;
      if (outcome.error) throw outcome.error;
      return outcome.result;
    }
    return { ok: true };
  }

  return {
    dispose() {
      stop();
      for (const probe of probes) probe.cancel();
      probes.clear();
    },
    async invoke(action, payload = {}) {
      switch (action) {
        case 'voice:list':
          return list();
        case 'voice:stop':
        case 'voice:unlisten':
          stop();
          return { ok: true };
        case 'voice:speak':
          return begin('speak', payload);
        case 'voice:listen':
          return begin('listen', payload);
        default:
          throw new Error('Operação de voz desconhecida.');
      }
    }
  };
}

module.exports = { createVoice, wakeMatch };
