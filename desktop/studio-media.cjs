const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');

const ffmpeg =
  process.platform !== 'win32' ? 'ffmpeg' :
    __dirname.includes('app.asar') ? path.join(process.resourcesPath, 'ffmpeg', 'ffmpeg.exe') :
      path.join(__dirname, '..', 'node_modules', '@seankit', 'ffmpeg-win32-x64', 'bin', 'ffmpeg.exe');
const number = (value, min, max, fallback) =>
  Number.isFinite(Number(value)) ? Math.min(max, Math.max(min, Number(value))) : fallback;

function run(binary, args, { cwd, signal, progress, input, inspect } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { cwd, signal, windowsHide: true, shell: false });
    try {
      os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {}
    let log = '';
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    child.stdout.on('data', (chunk) => {
      const time = /out_time_us=(\d+)/.exec(chunk);
      if (time) progress?.(+time[1] / 1e6);
    });
    child.stderr.on('data', (chunk) => {
      log = (log + chunk).slice(-64000);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0 || inspect) resolve(log);
      else reject(new Error(log.trim().slice(-650) || 'Processo interrompido.'));
    });
  });
}

const inputArgs = (file) => ['-protocol_whitelist', 'file,pipe', '-i', file];
function media(args, options) {
  return run(
    ffmpeg,
    [
      '-hide_banner',
      '-nostdin',
      '-y',
      '-filter_threads',
      '2',
      '-filter_complex_threads',
      '2',
      '-progress',
      'pipe:1',
      ...args,
    ],
    options,
  );
}

async function probe(file, signal) {
  const log = await media(inputArgs(file), { inspect: true, signal });
  const time = /Duration: (\d+):(\d+):([\d.]+)/.exec(log);
  const audio = /Audio: /.test(log);
  const visual = /Video: /.test(log);
  if (!visual && !audio) throw new Error('Mídia inválida ou sem faixa compatível.');
  return { audio, visual, duration: time ? +time[1] * 3600 + +time[2] * 60 + +time[3] : 0 };
}

function dimensions(p) {
  const side = [720, 1080, 1440, 2160].includes(+p.size) ? +p.size : 720;
  const wide = (side * 16) / 9;
  return p.ratio === '9:16' ? [side, wide] : p.ratio === '1:1' ? [side, side] : [wide, side];
}

function clock(seconds, kind) {
  const iso = new Date(Math.max(0, seconds) * 1000).toISOString().slice(11, 23);
  if (kind === 'ass') return iso.slice(1, -1);
  return kind === 'srt' ? iso.replace('.', ',') : iso;
}

function subtitles(cues, kind, p) {
  if (kind !== 'ass')
    return (
      (kind === 'vtt' ? 'WEBVTT\n\n' : '') +
      cues
        .map((cue, i) =>
          [i + 1, clock(cue.start, kind) + ' --> ' + clock(cue.end, kind), cue.text].join('\n'),
        )
        .join('\n\n') +
      '\n'
    );
  const [w, h] = dimensions(p);
  const font = Math.round((Math.min(w, h) * number(p.font, 2, 10, 5)) / 100);
  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: ' + w,
    'PlayResY: ' + h,
    '[V4+ Styles]',
    'Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding',
    'Style: Main,Arial,' +
      font +
      ',&H00FFE364,&H00FFFFFF,&H00150E09,&H60000000,-1,0,0,0,100,100,0,0,1,3,1,2,40,40,' +
      Math.round(h * 0.1) +
      ',1',
    '[Events]',
    'Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text',
  ];
  for (const cue of cues) {
    const words = String(cue.text)
      .replace(/[{}\\\r\n]/g, ' ')
      .trim()
      .split(/\s+/);
    const duration = Math.round((100 * (cue.end - cue.start)) / words.length);
    const line = p.karaoke
      ? words.map((word) => '{\\kf' + duration + '}' + word).join(' ')
      : '{\\c&HFFFFFF&}' + words.join(' ');
    header.push(
      'Dialogue: 0,' +
        clock(cue.start, 'ass') +
        ',' +
        clock(cue.end, 'ass') +
        ',Main,,0,0,0,,{\\fad(100,100)}' +
        line,
    );
  }
  return header.join('\n') + '\n';
}

function framing(p) {
  const [w, h] = dimensions(p);
  const size = w + ':' + h;
  const filters = [
    p.fit === 'contain'
      ? 'scale=' + size + ':force_original_aspect_ratio=decrease,pad=' + size + ':(ow-iw)/2:(oh-ih)/2'
      : 'scale=' +
        size +
        ':force_original_aspect_ratio=increase,crop=' +
        size +
        ':(iw-ow)*' +
        number(p.focus, 0, 1, 0.5) +
        ':(ih-oh)/2',
    'setsar=1',
  ];
  if (p.effect === 'cinema') filters.push('eq=contrast=1.12:saturation=1.18:gamma=1.05', 'vignette');
  if (p.effect === 'light') filters.push('eq=brightness=0.06:gamma=1.15', 'unsharp');
  if (p.effect === 'mono') filters.push('hue=s=0');
  if (p.effect === 'clean') filters.push('hqdn3d', 'unsharp');
  return filters.join(',');
}

async function render(p, clips, tracks, output, options) {
  const ext = path.extname(output).slice(1);
  const [w, h] = dimensions(p);
  const fps = [24, 30, 60].includes(+p.fps) ? +p.fps : 30;
  const args = [];
  const filters = [];
  const cues = [];
  let duration = 0;
  if (!clips.length) throw new Error('Adicione uma cena à timeline.');
  if (['png', 'jpg', 'webp'].includes(ext)) {
    const c = clips[0];
    return media(
      ['-ss', String(c.start), ...inputArgs(c.file), '-vf', framing(p), '-frames:v', '1', output],
      options,
    );
  }
  for (const [i, c] of clips.entries()) {
    const d = c.duration;
    const fade = Math.min(0.35, d / 3);
    args.push('-ss', String(c.start), '-t', String(d), ...inputArgs(c.file));
    let video = '[' + i + ':v]' + framing(p);
    if (c.image && p.zoom)
      video +=
        ",zoompan=z='1+0.09*on/" +
        Math.ceil(d * fps) +
        "':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=" +
        Math.ceil(d * fps) +
        ':s=' +
        w +
        'x' +
        h +
        ':fps=' +
        fps;
    video +=
      ',fps=' +
      fps +
      ',format=yuv420p,tpad=stop_mode=clone:stop_duration=' +
      d +
      ',trim=duration=' +
      d +
      ',setpts=PTS-STARTPTS';
    if (p.fade) video += ',fade=in:d=' + fade + ',fade=out:st=' + (d - fade) + ':d=' + fade;
    filters.push(video + '[v' + i + ']');
    const source = c.audio && !p.mute ? '[' + i + ':a]aresample=48000' : 'anullsrc=r=48000:cl=stereo';
    filters.push(
      source +
        ',aformat=channel_layouts=stereo,apad,atrim=duration=' +
        d +
        ',asetpts=PTS-STARTPTS[a' +
        i +
        ']',
    );
    if (c.caption) cues.push({ start: duration, end: duration + d, text: c.caption });
    duration += d;
  }
  filters.push(
    clips.map((_, i) => '[v' + i + '][a' + i + ']').join('') +
      'concat=n=' +
      clips.length +
      ':v=1:a=1[visual][base]',
  );
  let audio = '[base]';
  for (const [i, t] of tracks.entries()) {
    args.push(...inputArgs(t.file));
    filters.push(
      '[' +
        (clips.length + i) +
        ':a]aresample=48000,adelay=' +
        Math.round(t.start * 1000) +
        ':all=1,volume=' +
        t.volume +
        '[t' +
        i +
        ']',
    );
    audio += '[t' + i + ']';
  }
  filters.push(
    audio +
      'amix=inputs=' +
      (tracks.length + 1) +
      ':duration=first:normalize=0,' +
      (p.denoise ? 'afftdn,' : '') +
      'alimiter=limit=0.95[outa]',
  );
  const captions = p.cues?.length ? p.cues : cues;
  if (captions.length) {
    await fs.writeFile(path.join(options.cwd, 'captions.ass'), subtitles(captions, 'ass', p));
    filters.push('[visual]ass=captions.ass[outv]');
  }
  args.push(
    '-filter_complex',
    filters.join(';'),
    '-map',
    captions.length ? '[outv]' : '[visual]',
    '-map',
    '[outa]',
  );
  const web = ext === 'webm';
  const hevc = p.codec === 'hevc';
  const gpu = p.gpu && !web;
  const encoder = web
    ? 'libvpx-vp9'
    : gpu
      ? hevc
        ? 'hevc_nvenc'
        : 'h264_nvenc'
      : hevc
        ? 'libx265'
        : 'libx264';
  args.push(
    '-c:v',
    encoder,
    '-threads',
    p.mode === 'fast' ? '2' : '4',
    '-c:a',
    web ? 'libopus' : 'aac',
    '-b:a',
    '128k',
  );
  if (!web && !gpu)
    args.push('-preset', p.mode === 'quality' ? 'medium' : p.mode === 'fast' ? 'ultrafast' : 'veryfast');
  if (web) args.push('-deadline', 'realtime', '-cpu-used', '5');
  const rate = p.mb > 0 ? Math.round((number(p.mb, 1, 50000, 20) * 8000) / duration - 128) : +p.kbps;
  if (rate > 0 || p.mb > 0) args.push('-b:v', number(rate, 100, 150000, 4000) + 'k');
  else
    args.push(
      gpu ? '-cq' : '-crf',
      p.mode === 'quality' ? '17' : web ? '30' : '22',
      ...(web ? ['-b:v', '0'] : []),
    );
  if (ext === 'mp4') args.push('-movflags', '+faststart');
  try {
    await media([...args, output], { ...options, progress: (time) => options.progress(time / duration) });
  } catch (error) {
    if (!gpu || options.signal.aborted) throw error;
    return render({ ...p, gpu: false }, clips, tracks, output, options);
  }
}

async function cuts(file, duration, mode, options) {
  if (!duration) throw new Error('Selecione um vídeo com duração conhecida.');
  const out = await media(
    [
      ...inputArgs(file),
      '-vn',
      '-af',
      mode !== 'silence'
        ? 'astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=peaks.txt'
        : 'silencedetect=noise=-36dB:d=0.55',
      '-f',
      'null',
      '-',
    ],
    options,
  );
  const ranges = [];
  if (mode !== 'silence') {
    const peaks = await fs.readFile(path.join(options.cwd, 'peaks.txt'), 'utf8');
    const scores = new Map();
    const beats = [];
    let last = -90;
    for (const m of peaks.matchAll(/pts_time:([\d.]+)[^\n]*\n.*RMS_level=(-?[\d.]+)/g)) {
      if (+m[2] > -28 && +m[2] - last > 5 && +m[1] - (beats.at(-1) || 0) > 0.18) beats.push(+m[1]);
      last = +m[2];
      const start = Math.floor(+m[1] / 8) * 8;
      scores.set(start, (scores.get(start) || 0) + Math.pow(10, +m[2] / 20));
    }
    if (mode === 'beats') {
      if (!beats.length) throw new Error('Não encontrei batidas claras na primeira faixa.');
      return beats;
    }
    for (const [start] of [...scores]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .sort((a, b) => a[0] - b[0])) {
      ranges.push({ start, duration: Math.min(8, duration - start) });
    }
  } else {
    let start = 0;
    for (const m of out.matchAll(/silence_(start|end): ([\d.]+)/g)) {
      if (m[1] === 'start') ranges.push({ start, duration: +m[2] - start });
      start = +m[2];
    }
    ranges.push({ start, duration: duration - start });
  }
  return ranges.filter((c) => c.duration > 0.15).slice(0, 40);
}
module.exports = { media, run, render, probe, cuts, subtitles, number, dimensions, inputArgs };
