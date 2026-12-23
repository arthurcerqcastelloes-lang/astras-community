const fs = require('node:fs/promises');
const { setTimeout: delay } = require('node:timers/promises');
const { randomUUID, createHash } = require('node:crypto');
const { run, media, dimensions, inputArgs, number } = require('./studio-media.cjs');

async function checked(url, options) {
  const result = await fetch(url, { ...options, redirect: 'error' });
  if (!result.ok)
    throw new Error(new URL(url).host + ' retornou HTTP ' + result.status + '. Confira a configuração.');
  return result;
}

async function diffusionGraph(host, signal, p, prompt) {
  const result = await checked(host + '/object_info/CheckpointLoaderSimple', { signal });
  const names = (await result.json()).CheckpointLoaderSimple.input.required.ckpt_name[0];
  if (!names.length) throw new Error('Instale um checkpoint Stable Diffusion no ComfyUI.');
  const model =
    names.find((name) => name === p.checkpoint) ||
    names.find((name) => /sd.?1.5|v1-5/i.test(name)) ||
    names[0];
  const [width, height] = dimensions(p);
  const scale = Math.min(1, (p.mode === 'quality' ? 1280 : 768) / Math.max(width, height));
  const latent = {
    width: Math.round((width * scale) / 8) * 8,
    height: Math.round((height * scale) / 8) * 8,
    batch_size: 1,
  };
  const node = (class_type, inputs) => ({ class_type, inputs });
  return {
    1: node('CheckpointLoaderSimple', { ckpt_name: model }),
    2: node('CLIPTextEncode', { clip: ['1', 1], text: prompt }),
    3: node('CLIPTextEncode', { clip: ['1', 1], text: 'blurry, low quality, watermark' }),
    4: node('EmptyLatentImage', latent),
    5: node('KSampler', {
      model: ['1', 0],
      positive: ['2', 0],
      negative: ['3', 0],
      latent_image: ['4', 0],
      seed: Number(p.seed),
      steps: p.mode === 'fast' ? 14 : 25,
      cfg: 7,
      sampler_name: 'euler',
      scheduler: 'normal',
      denoise: 1,
    }),
    6: node('VAEDecode', { samples: ['5', 0], vae: ['1', 2] }),
    7: node('SaveImage', { images: ['6', 0], filename_prefix: 'ASTRAS' }),
  };
}

async function generate(p, prompt, reference, sound, options) {
  const { signal, workflow, credentials, confirm } = options;
  const [width, height] = dimensions(p);
  const values = {
    prompt,
    style: p.style || '',
    width,
    height,
    fps: +p.fps,
    seconds: +p.seconds,
    seed: +p.seed,
  };
  if (p.engine === 'api') {
    const url = new URL(p.endpoint);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Use uma API HTTPS.');
    if (
      !(await confirm(
        'Enviar à API de criação?',
        url.origin +
          '\nO serviço receberá o texto e as referências selecionadas e poderá cobrar conforme seu plano.',
      ))
    )
      throw new Error('Envio cancelado.');
    const headers = { 'Content-Type': 'application/json' };
    const key = credentials.get('creative:' + url.origin);
    if (key) headers.Authorization = 'Bearer ' + key;
    if (reference) values.image = (await fs.readFile(reference)).toString('base64');
    if (sound) values.audio = (await fs.readFile(sound)).toString('base64');
    const response = await checked(url, { signal, method: 'POST', headers, body: JSON.stringify(values) });
    const type = response.headers.get('content-type')?.split(';')[0];
    const ext = new Map([
      ['image/png', 'png'],
      ['image/jpeg', 'jpg'],
      ['image/webp', 'webp'],
      ['video/mp4', 'mp4'],
      ['video/webm', 'webm'],
    ]).get(type);
    if (!ext) throw new Error('A API deve retornar diretamente imagem ou vídeo.');
    return { ext, bytes: Buffer.from(await response.arrayBuffer()) };
  }
  const basic = p.engine === 'sd';
  if (!basic && !workflow) throw new Error('Importe um fluxo ComfyUI em formato API no Studio.');
  const host = 'http://127.0.0.1:8188';
  async function upload(file, key) {
    if (!file) return;
    const form = new FormData();
    const suffix = file.split('.').pop();
    form.append('image', new Blob([await fs.readFile(file)]), randomUUID() + '.' + suffix);
    const result = await checked(host + '/upload/image', { signal, method: 'POST', body: form });
    values[key] = (await result.json()).name;
  }
  if (!basic) await upload(reference, 'image');
  if (!basic) await upload(sound, 'audio');
  const graph = basic ? await diffusionGraph(host, signal, p, prompt) : structuredClone(workflow);
  const nodes = Object.values(graph);
  const positive = nodes.find(
    (n) => n.class_type === 'CLIPTextEncode' && !/negative/i.test(n._meta?.title || ''),
  );
  if (positive && !JSON.stringify(graph).includes('{{prompt}}')) positive.inputs.text = prompt;
  for (const node of nodes) {
    for (const [field, value] of Object.entries(node.inputs)) {
      if (Array.isArray(value)) continue;
      const token = typeof value === 'string' && /^\{\{(\w+)\}\}$/.exec(value);
      if (token) {
        if (values[token[1]] === undefined) throw new Error('O fluxo exige ' + token[1] + '.');
        node.inputs[field] = values[token[1]];
      } else if (field === 'seed' || field === 'noise_seed') node.inputs[field] = values.seed;
      else if (!basic && /Empty.*Latent/.test(node.class_type) && ['width', 'height'].includes(field))
        node.inputs[field] = values[field];
      else if (field === 'image' && node.class_type === 'LoadImage' && values.image)
        node.inputs.image = values.image;
    }
  }
  const response = await checked(host + '/prompt', {
    signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: graph }),
  });
  const id = (await response.json()).prompt_id;
  for (let attempt = 0; attempt < 1800; attempt++) {
    await delay(1000, null, { signal });
    const item = (await (await checked(host + '/history/' + id, { signal })).json())[id];
    if (!item) continue;
    if (item.status?.status_str === 'error')
      throw new Error('Falha no ComfyUI. Confira os modelos e a VRAM.');
    const files = Object.values(item.outputs).flatMap((n) => [
      ...(n.videos || []),
      ...(n.gifs || []),
      ...(n.images || []),
    ]);
    const file =
      files.find((f) => /\.(mp4|webm|mkv)$/i.test(f.filename)) ||
      files.find((f) => f.type === 'output') ||
      files[0];
    if (!file) throw new Error('Inclua um nó para salvar o resultado no fluxo.');
    const query = new URLSearchParams({
      filename: file.filename,
      subfolder: file.subfolder || '',
      type: file.type,
    });
    const output = await checked(host + '/view?' + query, { signal });
    return {
      ext: file.filename.split('.').pop().toLowerCase(),
      bytes: Buffer.from(await output.arrayBuffer()),
    };
  }
  throw new Error('O ComfyUI excedeu 30 minutos.');
}

async function narrate(text, p, output, options) {
  const { signal, settings, voiceLibrary, credentials, confirm } = options;
  const voice = settings.get().voice || {};
  const speed = number(p.speed, 0.7, 1.2, 1);
  if (p.eleven) {
    if (!/^[\w-]{5,100}$/.test(p.eleven)) throw new Error('ID ElevenLabs inválido.');
    const key = credentials.get('creative:eleven');
    if (!key) throw new Error('Salve a chave ElevenLabs em Integrações.');
    if (
      !(await confirm(
        'Gerar áudio com ElevenLabs?',
        text.length +
          ' caracteres. Esta ação envia o texto e consome créditos. Confirme que tem direito de usar esta voz.',
      ))
    )
      throw new Error('Narração cancelada.');
    const audio = await checked('https://api.elevenlabs.io/v1/text-to-speech/' + p.eleven, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', 'xi-api-key': key },
      body: JSON.stringify({
        text,
        model_id: 'eleven_multilingual_v2',
        voice_settings: {
          speed,
          style: number(p.expression, 0, 1, 0.4),
          stability: 0.5,
          similarity_boost: 0.75,
        },
      }),
    });
    await fs.writeFile(output, Buffer.from(await audio.arrayBuffer()));
  } else if (voice.voiceId?.startsWith('piper:')) {
    const v = await voiceLibrary.piperVoice(voice.voiceId);
    if (!v) throw new Error('Confira o modelo Piper em Voz.');
    await run(
      v.enginePath,
      [
        '--model',
        v.modelPath,
        '--config',
        v.configPath,
        '--output_file',
        output,
        '--length_scale',
        String(1 / speed),
      ],
      { signal, input: text.replace(/\s+/g, ' ') + '\n' },
    );
  } else {
    const script = [
      '$ErrorActionPreference="Stop"',
      '[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)',
      '$d=ConvertFrom-Json -InputObject ([Console]::ReadLine())',
      'Add-Type -AssemblyName System.Speech',
      '$v=[System.Speech.Synthesis.SpeechSynthesizer]::new()',
      'try { if($d.id){$v.SelectVoice($d.id)} else {$v.SelectVoiceByHints(0,0,0,[Globalization.CultureInfo]::GetCultureInfo("pt-BR"))}',
      '$v.Rate=$d.rate',
      '$v.SetOutputToWaveFile($d.file)',
      '$v.Speak($d.text)} finally {$v.Dispose()}',
    ].join('\n');
    await run(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      {
        signal,
        input:
          JSON.stringify({
            text,
            id: voice.voiceId?.startsWith('browser:') ? '' : voice.voiceId,
            file: output,
            rate: Math.round((speed - 1) * 10),
          }) + '\n',
      },
    );
  }
}

async function transcribe(file, options) {
  const { signal, cwd } = options;
  await media([...inputArgs(file), '-vn', '-ac', '1', '-ar', '16000', 'speech.wav'], options);
  const form = new FormData();
  form.append('file', new Blob([await fs.readFile(cwd + '/speech.wav')]), 'speech.wav');
  form.append('response_format', 'verbose_json');
  form.append('language', 'auto');
  const result = await checked('http://127.0.0.1:8080/inference', { method: 'POST', body: form, signal });
  const { segments } = await result.json();
  if (!segments?.length) throw new Error('O Whisper não retornou segmentos com tempos.');
  return segments.map(({ start, end, text }) => ({ start, end, text }));
}

async function obs(action, password, signal) {
  const types = {
    start: 'StartRecord',
    stop: 'StopRecord',
    buffer: 'StartReplayBuffer',
    replay: 'SaveReplayBuffer',
    end: 'StopReplayBuffer',
    status: 'GetRecordStatus',
  };
  if (!Object.hasOwn(types, action)) throw new Error('Ação OBS inválida.');
  const hash = (text) => createHash('sha256').update(text).digest('base64');
  return new Promise((resolve, reject) => {
    const socket = new WebSocket('ws://127.0.0.1:4455');
    const timer = setTimeout(() => finish(new Error('OBS sem resposta.')), 12000);
    function cancel() {
      finish(new Error('Operação cancelada.'));
    }
    function finish(error, result) {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      socket.close();
      if (error) reject(error);
      else resolve(result);
    }
    signal.addEventListener('abort', cancel, { once: true });
    socket.onerror = () => finish(new Error('Abra o OBS e habilite o servidor WebSocket na porta 4455.'));
    socket.onclose = () => finish(new Error('Confira a senha do OBS.'));
    socket.onmessage = (event) => {
      try {
        const { op, d } = JSON.parse(event.data);
        if (op === 0) {
          const auth = d.authentication;
          const authentication = auth ? hash(hash(password + auth.salt) + auth.challenge) : undefined;
          socket.send(JSON.stringify({ op: 1, d: { rpcVersion: 1, authentication, eventSubscriptions: 0 } }));
        } else if (op === 2)
          socket.send(JSON.stringify({ op: 6, d: { requestType: types[action], requestId: randomUUID() } }));
        else if (op === 7) {
          if (!d.requestStatus.result)
            throw new Error(d.requestStatus.comment || 'Ação indisponível no OBS.');
          finish(null, d.responseData || {});
        }
      } catch (error) {
        finish(error);
      }
    };
  });
}
module.exports = { generate, narrate, transcribe, obs };
