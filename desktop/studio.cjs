const path = require('node:path');
const fs = require('node:fs/promises');
const { createReadStream, existsSync } = require('node:fs');
const { Readable } = require('node:stream');
const { randomUUID } = require('node:crypto');
const { createCredentials, readPrivateJson, writePrivateJson } = require('./credentials.cjs');
const { media, render, probe, cuts, number, run, subtitles } = require('./studio-media.cjs');
const { generate, narrate, transcribe, obs } = require('./studio-services.cjs');

const types = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  mp4: 'video/mp4',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
  webm: 'video/webm',
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
};
const outputs = ['blend', 'fbx', 'glb', 'srt', 'vtt'];
const valid = /^[a-f0-9-]{36}\.[a-z0-9]+$/;
const extension = (file) => path.extname(file).slice(1).toLowerCase();

function createStudio(deps) {
  const { dataDir, dialog, confirm, permissions, settings, send, ai } = deps;
  const root = path.join(dataDir, 'Creative Studio');
  const registry = path.join(root, 'gallery.json');
  const assets = readPrivateJson(registry, []);
  const credentials = createCredentials(deps);
  const workflowFile = path.join(root, 'workflow.json');
  const binaryFile = path.join(root, 'blender.json');
  const ready = fs.mkdir(root, { recursive: true });
  let controller;
  let recorder;
  let recordingOBS = false;
  let replayOBS = false;
  let grant;

  function lookup(id) {
    const item = assets.find((a) => a.id === id);
    if (!item || !valid.test(item.id)) throw new Error('Escolha uma mídia da galeria.');
    return { ...item, file: path.join(root, item.id) };
  }
  async function add(file, name, signal) {
    const ext = extension(file);
    if (!Object.hasOwn(types, ext) && !outputs.includes(ext)) throw new Error('Formato incompatível.');
    const id = randomUUID() + '.' + ext;
    const dest = path.join(root, id);
    const info = outputs.includes(ext) ? {} : await probe(file, signal);
    if (types[ext]?.startsWith('image/')) info.duration = 0;
    signal?.throwIfAborted();
    await fs.copyFile(file, dest, 1);
    const item = { id, name, ext, ...info, image: types[ext]?.startsWith('image/') || false };
    writePrivateJson(registry, [item, ...assets]);
    assets.unshift(item);
    return item;
  }
  async function stream(request, id) {
    const item = lookup(id);
    if (!types[item.ext] && item.ext !== 'glb') return new Response(null, { status: 404 });
    const { size } = await fs.stat(item.file);
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range'));
    const start = range ? +range[1] : 0;
    const end = range?.[2] ? Math.min(+range[2], size - 1) : size - 1;
    if (start > end) return new Response(null, { status: 416 });
    const headers = {
      'Content-Type': types[item.ext] || 'model/gltf-binary',
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff',
    };
    if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
    const body =
      request.method === 'HEAD' ? null : Readable.toWeb(createReadStream(item.file, { start, end }));
    return new Response(body, { status: range ? 206 : 200, headers });
  }
  function clip(c) {
    const item = lookup(c.id);
    return {
      ...item,
      start: number(c.start, 0, 86400, 0),
      duration: number(c.duration, 0.1, 86400, 5),
      caption: String(c.caption || '').slice(0, 3000),
      volume: number(c.volume, 0, 2, 1),
    };
  }
  async function choose(extensions) {
    const { filePaths } = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'Studio', extensions }],
    });
    return filePaths[0];
  }
  async function forge(p, ref, options) {
    let blender = 'blender';
    if (process.platform === 'win32') {
      const base = path.join(process.env.ProgramFiles, 'Blender Foundation');
      const dirs = await fs.readdir(base).catch(() => []);
      blender =
        readPrivateJson(binaryFile, null) ||
        dirs
          .sort()
          .reverse()
          .map((d) => path.join(base, d, 'blender.exe'))
          .find(existsSync);
      if (!blender) throw new Error('Selecione o blender.exe do Blender 4.3 ou mais recente em Integrações.');
    }
    const resources = deps.packaged ? process.resourcesPath : path.join(__dirname, '..', 'resources');
    const config = path.join(options.cwd, 'data.json');
    await fs.writeFile(
      config,
      JSON.stringify({ motion: p.motion, movie: Boolean(p.movie), reference: ref?.image ? ref.file : null }),
    );
    await run(
      blender,
      [
        '--background',
        '--factory-startup',
        '--disable-autoexec',
        '-t',
        '3',
        '--python-exit-code',
        '1',
        '-P',
        path.join(resources, 'studio', 'forge.py'),
        '--',
        config,
      ],
      options,
    );
    const results = [];
    const files = ['guardian.blend', 'guardian.fbx', 'guardian.glb', 'preview.png'];
    if (p.movie) {
      await media(
        [
          '-framerate',
          '24',
          '-i',
          'frame-%04d.png',
          '-vf',
          'hqdn3d=4:3:6:4',
          '-pix_fmt',
          'yuv420p',
          '-c:v',
          'libx264',
          '-crf',
          '17',
          'guardian.mp4',
        ],
        options,
      );
      files.push('guardian.mp4');
    }
    for (const file of files) {
      results.push(await add(path.join(options.cwd, file), file, options.signal));
    }
    return results;
  }
  async function work(action, p, options) {
    const { cwd, signal } = options;
    const ref = p.selected ? lookup(p.selected) : null;
    const text = String(p.prompt || '')
      .trim()
      .slice(0, 12000);
    const make = async (ext, bytes, name) => {
      if (!Object.hasOwn(types, ext) && !['srt', 'vtt'].includes(ext))
        throw new Error('Formato incompatível.');
      const file = path.join(cwd, 'result.' + ext);
      await fs.writeFile(file, bytes);
      return add(file, name + '.' + ext, signal);
    };
    if (action === 'forge') return forge(p, ref, options);
    if (action === 'generate') {
      const sound = p.sound ? lookup(p.sound).file : null;
      const result = await generate(
        p,
        text + ' ' + (p.style || ''),
        ref?.image ? ref.file : null,
        sound,
        options,
      );
      return make(result.ext, result.bytes, text.slice(0, 42));
    }
    if (action === 'voice') {
      const ext = p.eleven ? 'mp3' : 'wav';
      const file = path.join(cwd, 'voice.' + ext);
      await narrate(text, p, file, options);
      return add(file, 'Narração.' + ext, signal);
    }
    if (action === 'ai') {
      const provider = settings.get().provider;
      if (
        (provider !== 'ollama' ||
          (settings.get().localEndpoint &&
            !/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::|\/|$)/i.test(settings.get().localEndpoint))) &&
        !(await confirm(
          'Consultar o provedor de IA?',
          provider + ' receberá o texto. A consulta pode ter custo conforme seu plano.',
        ))
      )
        throw new Error('Consulta cancelada.');
      const result = await ai.invoke('ai:send', { message: text, transient: true });
      signal.throwIfAborted();
      return result.reply;
    }
    if (action === 'subtitles') {
      const kind = p.kind === 'vtt' ? 'vtt' : 'srt';
      return make(kind, subtitles(p.cues, kind, p), 'Legendas');
    }
    if (action === 'render') {
      const ext = String(p.format);
      if (!Array.isArray(p.clips) || !Array.isArray(p.tracks) || p.clips.length > 40 || p.tracks.length > 12)
        throw new Error('Timeline inválida.');
      if (!['mp4', 'mkv', 'webm', 'png', 'jpg', 'webp'].includes(ext)) throw new Error('Formato inválido.');
      const file = path.join(cwd, 'render.' + ext);
      await render(p, p.clips.slice(0, 40).map(clip), p.tracks.slice(0, 12).map(clip), file, options);
      return add(file, String(p.name).slice(0, 60) + '.' + ext, signal);
    }
    if (!ref) throw new Error('Selecione uma mídia na galeria.');
    if (action === 'split') {
      const details = await media(['-protocol_whitelist', 'file,pipe', '-i', ref.file], {
        ...options,
        inspect: true,
      });
      const count = (details.match(/Stream #0:.*Audio:/g) || []).length;
      if (!count) throw new Error('Não encontrei áudio na seleção.');
      const list = [];
      for (let i = 0; i < Math.min(count, 12); i++) {
        const out = path.join(cwd, 'track-' + i + '.m4a');
        await media(
          [
            '-protocol_whitelist',
            'file,pipe',
            '-i',
            ref.file,
            '-map',
            '0:a:' + i,
            '-c:a',
            'aac',
            '-b:a',
            '192k',
            out,
          ],
          options,
        );
        list.push(await add(out, 'Áudio ' + (i + 1) + ' · ' + ref.name + '.m4a', signal));
      }
      return list;
    }
    if (action === 'retouch') {
      if (!ref.image) throw new Error('Selecione uma imagem.');
      const output = path.join(cwd, 'edit.png');
      const args = ['-i', ref.file];
      if (p.remove) {
        const box = ['x', 'y', 'w', 'h'].map((k) => Math.round(number(p[k], 1, 20000, 1)));
        args.push('-vf', 'delogo=' + box.join(':'));
      } else {
        const color = /^#[a-f0-9]{6}$/i.test(p.color) ? p.color.slice(1) : '00ff00';
        const filter = 'format=rgba,colorkey=0x' + color + ':' + number(p.tolerance, 0.01, 1, 0.19) + ':0.08';
        if (p.background) {
          const bg = lookup(p.background);
          if (!bg.image) throw new Error('Escolha uma imagem para o fundo.');
          args.push(
            '-i',
            bg.file,
            '-filter_complex',
            '[0:v]' + filter + '[fg];[1:v][fg]scale2ref[bg][front];[bg][front]overlay',
          );
        } else args.push('-vf', filter);
      }
      await media([...args, '-frames:v', '1', output], options);
      return add(output, 'Retoque.png', signal);
    }
    if (action === 'beats') return cuts(ref.file, ref.duration, 'beats', options);
    if (action === 'transcribe') return transcribe(ref.file, options);
    if (action === 'cut') return cuts(ref.file, ref.duration, p.cutMode, options);
    throw new Error('Ação desconhecida.');
  }
  async function finish() {
    grant = null;
    const current = recorder;
    recorder = null;
    if (!current) return;
    await current.handle.close();
    await current.mic?.handle.close();
    try {
      const fixed = current.file + '.fixed.webm';
      try {
        await media(['-i', current.file, '-c', 'copy', fixed], {});
        const video = await add(fixed, 'Captura.webm');
        if (current.mic) {
          const mic = await add(current.mic.path, 'Microfone.webm').catch(() => null);
          if (mic) return { ...video, mic };
        }
        return video;
      } finally {
        await fs.rm(fixed, { force: true });
      }
    } finally {
      await fs.rm(current.file, { force: true });
      if (current.mic) await fs.rm(current.mic.path, { force: true });
    }
  }
  async function invoke(action, p) {
    await ready;
    if (action === 'stop') return stop();
    if (action === 'finish') return finish();
    if (action === 'list') return { assets, workflow: existsSync(workflowFile), recordingOBS, replayOBS };
    permissions.assertActive();
    if (action === 'record') {
      if (!settings.get().screenCapture || recorder)
        throw new Error('Confira a permissão de captura e a gravação atual.');
      const source = (await deps.sources()).find((item) => item.id === p.id);
      if (
        !source ||
        !(await confirm(
          'Gravar ' + source.name + '?',
          [
            p.audio ? 'Inclui todo o áudio do computador.' : 'Vídeo sem áudio do sistema.',
            p.mic ? 'Inclui uma faixa do microfone padrão.' : '',
          ].join(' '),
        ))
      )
        throw new Error('Gravação cancelada.');
      permissions.assertActive();
      const file = path.join(root, randomUUID() + '.webm');
      if (p.mic && !settings.get().voiceEnabled)
        throw new Error('Autorize o microfone em Configurações → Voz.');
      if (recorder) throw new Error('Uma gravação já está ativa.');
      recorder = { file };
      try {
        recorder.handle = await fs.open(file, 'wx');
        if (p.mic) {
          const micPath = path.join(root, randomUUID() + '.webm');
          recorder.mic = { path: micPath, handle: await fs.open(micPath, 'wx') };
        }
      } catch (error) {
        await recorder.handle?.close();
        recorder = null;
        throw error;
      }
      grant = { ...source, audio: Boolean(p.audio), expires: Date.now() + 10000 };
      return true;
    }
    if (action === 'chunk') {
      if (
        !recorder ||
        !settings.get().screenCapture ||
        !(p.data instanceof Uint8Array) ||
        p.data.length > 32000000
      )
        throw new Error('Gravação interrompida.');
      if (p.mic) {
        if (!recorder.mic || !settings.get().voiceEnabled) throw new Error('Microfone indisponível.');
        await recorder.mic.handle.writeFile(p.data);
      } else await recorder.handle.writeFile(p.data);
      return;
    }
    if (action === 'obs') {
      if (['start', 'buffer'].includes(p.op)) {
        if (!settings.get().screenCapture || settings.get().excludedApps.length)
          throw new Error('O OBS requer captura autorizada sem exclusões de janelas.');
        if (
          !(await confirm(
            'Autorizar a cena do OBS?',
            'Confira no OBS as fontes, o microfone e as faixas de áudio antes de continuar.',
          ))
        )
          throw new Error('Cancelado.');
      }
      permissions.assertActive();
      const result = await obs(p.op, credentials.get('creative:obs'), permissions.signal());
      if (p.op === 'start') recordingOBS = true;
      if (p.op === 'buffer') replayOBS = true;
      if (p.op === 'end') replayOBS = false;
      if (p.op === 'stop') {
        recordingOBS = false;
        if (result.outputPath && (await confirm('Importar gravação do OBS?', result.outputPath)))
          return add(result.outputPath, 'OBS · ' + path.basename(result.outputPath));
      }
      return result;
    }
    if (action === 'key') {
      const service = ['obs', 'eleven'].includes(p.service) ? p.service : new URL(p.endpoint).origin;
      credentials.set('creative:' + service, p.secret);
      return;
    }
    if (action === 'save') {
      const a = lookup(p.id);
      const { filePath } = await dialog.showSaveDialog({
        defaultPath: a.name.replace(/[^\p{L}\d ._-]/gu, '_'),
        filters: [{ name: a.ext, extensions: [a.ext] }],
      });
      if (filePath && extension(filePath) === a.ext) await fs.copyFile(a.file, filePath);
      else if (filePath) throw new Error('Preserve a extensão .' + a.ext);
      return;
    }
    if (action === 'import') {
      const file = await choose(Object.keys(types));
      if (file) return add(file, path.basename(file), permissions.signal());
      return;
    }
    if (action === 'blender') {
      const file = await choose(['exe']);
      if (
        file &&
        path.basename(file).toLowerCase() === 'blender.exe' &&
        (await confirm('Usar esta instalação do Blender?', file))
      )
        writePrivateJson(binaryFile, file);
      return;
    }
    if (action === 'workflow') {
      const file = await choose(['json']);
      if (!file) return;
      const graph = JSON.parse(await fs.readFile(file, 'utf8'));
      if (!Object.keys(graph).length || !Object.values(graph).every((n) => n?.class_type && n.inputs))
        throw new Error('Exporte o workflow em formato API.');
      if (
        await confirm(
          'Autorizar o fluxo local do ComfyUI?',
          file + '\nConfira os nós instalados e possíveis serviços pagos usados pelo fluxo.',
        )
      )
        writePrivateJson(workflowFile, graph);
      return;
    }
    if (controller) throw new Error('O Studio já está processando uma tarefa.');
    controller = new AbortController();
    let cwd;
    try {
      const signal = AbortSignal.any([controller.signal, permissions.signal()]);
      cwd = await fs.mkdtemp(path.join(root, 'job-'));
      return await work(action, p, {
        ...deps,
        cwd,
        signal,
        credentials,
        workflow: readPrivateJson(workflowFile, null),
        progress: (value) => send('studio:progress', Math.min(100, Math.round(value * 100))),
      });
    } finally {
      controller = null;
      if (cwd) await fs.rm(cwd, { recursive: true, force: true }).catch(() => {});
    }
  }
  function stop() {
    controller?.abort();
    grant = null;
    send('studio:stop', true);
    for (const op of [recordingOBS ? 'stop' : null, replayOBS ? 'end' : null].filter(Boolean)) {
      obs(op, credentials.get('creative:obs'), new AbortController().signal)
        .then(() => {
          if (op === 'stop') recordingOBS = false;
          else replayOBS = false;
        })
        .catch(() => send('studio:error', 'Verifique a gravação no OBS.'));
    }
  }
  return {
    invoke,
    stream,
    stop,
    stopMicrophone() {
      if (recorder?.mic) stop();
    },
    hasGrant: () => grant && grant.expires > Date.now() && settings.get().screenCapture,
    takeGrant() {
      const current = grant;
      grant = null;
      if (current && current.expires > Date.now() && settings.get().screenCapture) return current;
    },
  };
}
module.exports = { createStudio };
