import './studio.css';
import { viewModel } from './studio-model.js';
import { api } from './bridge.js';
import { escapeHtml as e, icon } from './ui-utils.js';
import { mountMascot } from './mascot.js';

const storage = 'astras.creative.v1';
const defaults = () => ({
  name: 'Projeto ' + new Date().toLocaleDateString('pt-BR'),
  prompt: '',
  style: 'Cinematográfico',
  engine: 'sd',
  size: 720,
  ratio: '16:9',
  fps: 30,
  seconds: 5,
  format: 'mp4',
  codec: 'h264',
  mode: 'balanced',
  zoom: true,
  fade: true,
  seed: 31415,
  motion: 'transform',
  fit: 'cover',
  focus: 0.5,
  font: 5,
  speed: 1,
  expression: 0.4,
  clips: [],
  tracks: [],
  cues: [],
  history: [],
});
let state = { projects: [defaults()], index: 0 };
try {
  state = JSON.parse(localStorage.getItem(storage)) || state;
} catch {}
let p = state.projects[state.index];
let gallery = [],
  hardware,
  games = [],
  sources = [],
  workflow = false;
let refresh = () => {},
  report = () => {},
  notice = () => {};
let status = 'Pronto',
  active = false,
  queue = [],
  generation = 0,
  capture,
  recordingOBS = false,
  replayOBS = false;
let tab = 'Criar',
  progress = 0,
  mascot;
const call = (action, data = {}) => api.invoke('studio:' + action, data);
const asset = (id) => gallery.find((a) => a.id === id);
const selected = () => asset(p.selected);
const url = (id) => 'astras://app/studio/' + id;
const button = (action, label, primary = false) =>
  '<button type="button" class="button ' +
  (primary ? 'primary' : 'ghost') +
  '" data-action="' +
  action +
  '">' +
  e(label) +
  '</button>';
const fixed = (n) => Math.round(n * 100) / 100;
const total = () => p.clips.reduce((n, c) => n + c.duration, 0);
function save() {
  try {
    localStorage.setItem(storage, JSON.stringify(state));
  } catch {
    notice('Espaço insuficiente para salvar o projeto.', true);
  }
}
function checkpoint() {
  const { history, ...data } = p;
  history.unshift({ time: new Date().toLocaleTimeString(), data: structuredClone(data) });
  history.length = Math.min(15, history.length);
}
function update(text, value = 0) {
  status = text;
  progress = value;
  report();
}
async function reload() {
  const data = await call('list');
  gallery = data.assets;
  workflow = data.workflow;
  recordingOBS = data.recordingOBS;
  replayOBS = data.replayOBS;
}
function stopLocal() {
  generation++;
  queue = [];
  if (capture?.state === 'recording') capture.stop();
  update('Interrompido');
}
export function initStudio(notify) {
  notice = notify;
  api.on('studio:stop', stopLocal);
  api.on('studio:error', (text) => notice(text, true));
  api.on('studio:progress', (amount) => update('Renderizando · ' + amount + '%', amount));
}
function enqueue(action) {
  queue.push({ action, request: { prompt: p.prompt, selected: p.selected, format: p.format } });
  report();
  if (!active) void drain();
}
async function drain() {
  active = true;
  const id = generation;
  while (queue.length && id === generation) {
    const { action, request } = queue.shift();
    const original = { prompt: p.prompt, selected: p.selected, format: p.format };
    Object.assign(p, request);
    update('Processando · ' + action);
    mascot?.setState('thinking');
    try {
      const task = async (name, data) => {
        if (id !== generation) throw new Error('Interrompido');
        const result = await call(name, data);
        if (id !== generation) throw new Error('Interrompido');
        return result;
      };
      await reload();
      checkpoint();
      const result = await execute(action, task);
      if (original.prompt !== request.prompt && p.prompt === request.prompt) p.prompt = original.prompt;
      if (id !== generation) break;
      await reload();
      save();
      update(result || 'Concluído', 100);
      notice(result || 'Conteúdo salvo na galeria.');
    } catch (err) {
      queue = [];
      if (err.message.includes('fetch failed'))
        update('Serviço indisponível. Inicie o ComfyUI em 8188 ou o Whisper em 8080, conforme a ação.');
      else update(err.message);
      notice(err.message, true);
    }
    refresh();
  }
  active = false;
  mascot?.setState('idle');
  report();
  if (queue.length) void drain();
}
function append(item) {
  if (!item) throw new Error('Selecione um item na galeria.');
  if (item.visual)
    p.clips.push({ id: item.id, duration: item.duration || +p.seconds, start: 0, caption: '' });
  else if (item.audio) p.tracks.push({ id: item.id, start: 0, volume: 1 });
  else throw new Error('Escolha uma imagem, um vídeo ou um áudio.');
}
function captions() {
  if (p.cues.length) return p.cues;
  let start = 0;
  return p.clips
    .map((c) => {
      const cue = { start, end: start + c.duration, text: c.caption };
      start += c.duration;
      return cue;
    })
    .filter((c) => c.text);
}
function payload() {
  const { history, ...value } = p;
  return value;
}
function parseJSON(text) {
  return JSON.parse(text.replace(/^\x60{3}(?:json)?\s*/, '').replace(/\s*\x60{3}$/, ''));
}
async function execute(action, task) {
  if (action === 'Separar') {
    const items = await task('split', { selected: p.selected });
    if (items.length + p.tracks.length > 12)
      throw new Error('Faixas salvas na galeria. Libere espaço na timeline.');
    p.mute = true;
    for (const item of items) append(item);
  } else if (action === 'Fundo' || action === 'Objeto') {
    p.selected = (await task('retouch', { ...payload(), remove: action === 'Objeto' })).id;
  } else if (action === 'Ritmo') {
    if (!p.clips.length || !p.tracks.length) throw new Error('Adicione cenas e uma faixa de música.');
    const beats = await task('beats', { selected: p.tracks[0].id });
    let t = 0;
    for (const clip of p.clips) {
      const end = t + clip.duration;
      const candidates = beats
        .map((v) => v + p.tracks[0].start)
        .filter((v) => v > t + 0.2 && Math.abs(v - end) < 0.45);
      const nearest = candidates.sort((a, b) => Math.abs(a - end) - Math.abs(b - end))[0];
      if (nearest) clip.duration = fixed(nearest - t);
      t += clip.duration;
    }
  } else if (action === 'Importar') {
    const item = await task('import');
    if (!item) return 'Importação cancelada';
    p.selected = item.id;
    append(item);
  } else if (action === 'Modelar') {
    const items = await task('forge', payload());
    p.selected = items.at(-1).id;
    if (p.movie) append(items.at(-1));
    return 'Modelo verificado · BLEND, FBX, GLB e prévia na galeria';
  } else if (action === 'Imagem' || action === 'Variação' || action.startsWith('Refazer')) {
    if (!p.prompt) throw new Error('Descreva a cena.');
    const index = Number(action.split(' ')[1]);
    const c = p.clips[index];
    const item = await task('generate', {
      ...payload(),
      prompt: c?.description || p.prompt,
      selected: c?.reference || p.selected,
      seed: action === 'Imagem' ? p.seed : Math.floor(Math.random() * 1e9),
    });
    p.selected = item.id;
    if (c) c.id = item.id;
    else append(item);
  } else if (action === 'Narrar') {
    if (!p.prompt) throw new Error('Escreva o texto da narração.');
    const item = await task('voice', payload());
    append(item);
    p.selected = item.id;
  } else if (action === 'Criar vídeo') {
    if (!p.prompt) throw new Error('Descreva o vídeo.');
    if (p.engine === 'comfy' && !workflow)
      throw new Error('Importe o fluxo do ComfyUI em Integrações antes de gerar as cenas.');
    if (
      p.clips.length &&
      !window.confirm('Substituir a timeline pelo novo roteiro? A versão anterior fica no histórico.')
    )
      return 'Cancelado';
    const plan = parseJSON(
      await task('ai', {
        prompt:
          'Responda em JSON puro {"title":"","description":"","hashtags":"","scenes":[{"visual":"","speech":""}]}. Planeje de 1 a 5 cenas. Repita os detalhes dos personagens para continuidade e escreva narração breve em português. Estilo ' +
          p.style +
          '. Tema ' +
          p.prompt,
      }),
    );
    if (!plan.scenes?.length) throw new Error('O modelo não devolveu cenas. Tente novamente.');
    const reference = p.selected;
    p.clips = [];
    p.tracks = [];
    p.cues = [];
    p.copy = [plan.title, plan.description, plan.hashtags].join('\n');
    for (const [i, scene] of plan.scenes.slice(0, 5).entries()) {
      update('Criando cena ' + (i + 1));
      const item = await task('generate', { ...payload(), selected: reference, prompt: scene.visual });
      const speech = String(scene.speech || '');
      const sound = speech && !p.silent ? await task('voice', { ...payload(), prompt: speech }) : null;
      if (sound) p.tracks.push({ id: sound.id, start: total(), volume: 1 });
      p.clips.push({
        id: item.id,
        start: 0,
        duration: Math.max(+p.seconds, sound?.duration || 0),
        caption: speech,
        description: scene.visual,
        reference,
      });
      save();
    }
    p.format = 'mp4';
    return execute('Renderizar', task);
  } else if (action === 'Short' || action === 'Silêncios') {
    const ranges = await task('cut', {
      selected: p.selected,
      cutMode: action === 'Short' ? 'short' : 'silence',
    });
    if (!ranges.length) throw new Error('Sem trechos audíveis para o corte.');
    p.clips = ranges.map((r) => ({ ...r, id: p.selected, caption: '' }));
    p.tracks = [];
    p.cues = [];
    if (action === 'Short') p.ratio = '9:16';
    tab = 'Editar';
  } else if (action === 'Transcrever') {
    p.cues = await task('transcribe', { selected: p.selected });
    if (p.dub) {
      p.dub = false;
      const speech = await task('voice', { ...payload(), prompt: p.cues.map((c) => c.text).join(' ') });
      p.mute = true;
      append(speech);
    }
  } else if (action === 'Traduzir') {
    const cues = captions();
    if (!cues.length) throw new Error('Adicione legendas.');
    const lines = parseJSON(
      await task('ai', {
        prompt:
          'Traduza para ' +
          (p.language || 'inglês') +
          '. Retorne apenas um array JSON de strings na mesma ordem. ' +
          JSON.stringify(cues.map((c) => c.text)),
      }),
    );
    if (!Array.isArray(lines) || lines.length !== cues.length || lines.some((v) => typeof v !== 'string'))
      throw new Error('Confira a resposta do tradutor.');
    p.cues = cues.map((c, i) => ({ ...c, text: lines[i] }));
  } else if (['srt', 'vtt'].includes(action)) {
    if (!captions().length) throw new Error('Adicione legendas.');
    p.selected = (await task('subtitles', { kind: action, cues: captions() })).id;
  } else if (action === 'Publicação') {
    p.copy = await task('ai', {
      prompt:
        'Crie título, descrição curta e hashtags para esta publicação: ' +
        p.prompt +
        ' ' +
        captions()
          .map((c) => c.text)
          .join(' '),
    });
  } else if (action === 'Renderizar' || action === 'Miniatura' || action === 'Prévia') {
    const still = ['png', 'jpg', 'webp'].includes(p.format) || action === 'Miniatura';
    const data = payload();
    if (still && selected()?.visual) data.clips = [{ id: p.selected, start: +p.frame || 0, duration: 1 }];
    if (action === 'Miniatura') data.format = 'png';
    if (action === 'Prévia') Object.assign(data, { format: 'mp4', mode: 'fast', size: 720, codec: 'h264' });
    if (data.clips.length > 40 || data.tracks.length > 12) throw new Error('Limite de 40 cenas e 12 faixas.');
    p.selected = (await task('render', data)).id;
    return 'Exportação concluída · use Salvar como na galeria';
  } else if (action.startsWith('OBS ')) {
    const result = await task('obs', { op: action.slice(4) });
    if (result?.id) {
      p.selected = result.id;
      append(result);
    }
  }
}

async function record() {
  if (capture) return;
  if (!p.source) throw new Error('Liste e selecione uma fonte de captura no Studio.');
  await call('record', { id: p.source, audio: p.audio, mic: p.mic });
  let stream, micStream, micRecorder;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 30, height: { ideal: 720 } },
      audio: !!p.audio,
    });
    if (p.mic) {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micRecorder = new MediaRecorder(micStream, { mimeType: 'audio/webm;codecs=opus' });
    }
    capture = new MediaRecorder(stream, {
      mimeType: 'video/webm;codecs=vp8,opus',
      videoBitsPerSecond: 4500000,
    });
    let writes = Promise.resolve();
    const write = (mic) => (event) => {
      writes = writes
        .then(async () => call('chunk', { mic, data: new Uint8Array(await event.data.arrayBuffer()) }))
        .catch((error) => {
          notice(error.message, true);
          if (capture?.state === 'recording') capture.stop();
        });
    };
    capture.ondataavailable = write(false);
    if (micRecorder) micRecorder.ondataavailable = write(true);
    capture.onstop = async () => {
      if (micRecorder?.state === 'recording')
        await new Promise((resolve) => {
          micRecorder.onstop = resolve;
          micRecorder.stop();
        });
      micStream?.getTracks().forEach((track) => track.stop());
      stream.getTracks().forEach((track) => track.stop());
      try {
        await writes;
        const item = await call('finish');
        if (item) {
          await reload();
          p.selected = item.id;
          const offset = total();
          append(item);
          if (item.mic) p.tracks.push({ id: item.mic.id, volume: 1, start: offset });
          save();
          notice('Gravação salva na galeria.');
          if (p.autoShort) enqueue('Short');
        }
      } catch (error) {
        notice(error.message, true);
      } finally {
        capture = null;
        refresh();
      }
    };
    stream.getVideoTracks()[0].onended = () => {
      if (capture?.state === 'recording') capture.stop();
    };
    micRecorder?.start(1000);
    capture.start(1000);
    notice('Gravação iniciada. Diga “parar gravação” para encerrar.');
    refresh();
  } catch (err) {
    stream?.getTracks().forEach((t) => t.stop());
    micStream?.getTracks().forEach((t) => t.stop());
    capture = null;
    await call('finish').catch(() => {});
    throw err;
  }
}

export function studioCommand(text) {
  const value = text.trim().replace(/^(?:olá?[, ]+)?astras[, :]+/iu, '');
  if (/^(?:remova|retire) (?:o )?fundo (?:da|dessa) imagem/i.test(value)) {
    enqueue('Fundo');
    return { handled: true, studio: true, ok: true, text: 'Remoção da cor de fundo adicionada à fila.' };
  }
  const match =
    /^(?:crie|gere|faça|modele|anime|edite)\s+(?:(?:um|uma|esse|essa|a|o)\s+)?(vídeo|video|wallpaper|imagem|thumbnail|personagem|modelo 3d|minotauro|dragão)\b/iu.exec(
      value,
    );
  const reply = (text) => ({ handled: true, studio: true, ok: true, text });
  if (/^(?:abra|abrir) (?:o )?(?:creative )?studio/i.test(value)) return reply('Creative Studio aberto.');
  if (/^(?:pare|parar|finalize|encerrar) (?:a )?gravação/i.test(value)) {
    if (capture?.state === 'recording') capture.stop();
    else if (recordingOBS) enqueue('OBS stop');
    else return reply('Nenhuma gravação iniciada pelo Studio.');
    return reply('Finalizando gravação.');
  }
  if (/^(?:grave|gravar|inicie a gravação)\b/i.test(value)) {
    tab = 'Gravar';
    p.autoShort = /short/i.test(value);
    if (p.source && !sources.some((s) => s.id === p.source)) p.source = '';
    if (!p.source) return reply('Selecione a janela ou tela em Gravar e confirme a captura.');
    void record().catch((err) => notice(err.message, true));
    return reply('Confira a fonte na confirmação de captura.');
  }
  if (/^export(?:e|ar) (?:o )?(?:vídeo|video|projeto)/i.test(value)) {
    enqueue('Renderizar');
    return reply('Exportação na fila do Studio.');
  }
  if (!match) return null;
  p.prompt = value;
  if (/4k/i.test(value)) p.size = 2160;
  if (/short|reels|tiktok/i.test(value)) p.ratio = '9:16';
  if (/^edite/i.test(value)) {
    if (/remova (?:o )?fundo/i.test(value)) enqueue('Fundo');
    tab = 'Editar';
    if (/narra|voz importada/i.test(value) && /legenda/i.test(value)) p.dub = true;
    if (/legenda/i.test(value)) {
      p.karaoke = true;
      enqueue('Transcrever');
    }
    if (/ilumin|clare/i.test(value)) p.effect = 'light';
    if (/preto e branco/i.test(value)) p.effect = 'mono';
    if (/ruído/i.test(value)) p.denoise = true;
    if (/silêncio/i.test(value)) enqueue('Silêncios');
    save();
    refresh();
    return reply('Confira a edição na timeline do Studio.');
  }
  const model = /personagem|modelo 3d|minotauro|dragão/i.test(match[1]);
  tab = model ? '3D' : 'Criar';
  if (/combate/i.test(value)) p.motion = 'combat';
  enqueue(model ? 'Modelar' : /v[ií]deo/i.test(match[1]) ? 'Criar vídeo' : 'Imagem');
  save();
  refresh();
  return reply('Pedido adicionado ao Creative Studio. Acompanhe o processamento pelo painel.');
}

function field(key, title, type = 'text', step = 'any') {
  return (
    '<label>' +
    e(title) +
    '<input data-key="' +
    key +
    '" type="' +
    type +
    '" step="' +
    step +
    '" value="' +
    e(String(p[key] ?? '')) +
    '"></label>'
  );
}
function select(key, title, items) {
  return (
    '<label>' +
    e(title) +
    '<select data-key="' +
    key +
    '">' +
    items
      .map((item) => {
        const [value, label] = Array.isArray(item) ? item : [item, item];
        return (
          '<option value="' +
          e(String(value)) +
          '" ' +
          (String(p[key]) === String(value) ? 'selected' : '') +
          '>' +
          e(String(label)) +
          '</option>'
        );
      })
      .join('') +
    '</select></label>'
  );
}
function toggle(key, title) {
  return (
    '<label class="st-check"><input data-key="' +
    key +
    '" type="checkbox" ' +
    (p[key] ? 'checked' : '') +
    '>' +
    e(title) +
    '</label>'
  );
}
const grid = (...items) => '<div class="st-grid">' + items.join('') + '</div>';
const actions = (...items) =>
  '<div class="st-actions">' +
  items.map((item) => (Array.isArray(item) ? button(...item) : button(item, item))).join('') +
  '</div>';
const area = (key, label) =>
  '<label>' + label + '<textarea rows="3" data-key="' + key + '">' + e(p[key] || '') + '</textarea></label>';
function panel() {
  const size = select('size', 'Resolução', [720, 1080, 1440, [2160, '4K']]);
  const ratio = select('ratio', 'Proporção', ['16:9', '9:16', '1:1']);
  const prompt = area('prompt', 'Descrição ou texto para narrar');
  if (tab === 'Criar')
    return (
      prompt +
      grid(
        field('style', 'Estilo'),
        select('engine', 'Geração', [
          ['sd', 'Stable Diffusion local'],
          ['comfy', 'ComfyUI · fluxo'],
          ['api', 'API HTTPS'],
        ]),
        size,
        ratio,
        field('seconds', 'Segundos por cena', 'number'),
        field('seed', 'Semente', 'number'),
      ) +
      toggle('silent', 'Criar vídeo sem narração') +
      actions(['Criar vídeo', 'Criar vídeo', true], 'Imagem', 'Variação', 'Publicação') +
      '<small>' +
      (p.engine === 'sd'
        ? 'ComfyUI local · checkpoint SD 1.5. Para usar referências, escolha um fluxo.'
        : p.engine === 'comfy'
          ? workflow
            ? 'Fluxo local carregado.'
            : 'Carregue um fluxo ComfyUI em Integrações.'
          : 'Configure o endereço em Integrações.') +
      ' O vídeo usa o provedor de conversa para o roteiro.</small>' +
      area('copy', 'Título, descrição e hashtags')
    );
  if (tab === '3D')
    return (
      '<h3>Forja de personagens</h3><p>Crie um guardião articulado. A imagem selecionada orienta a paleta e as proporções do corpo.</p>' +
      select('motion', 'Animação', [
        ['transform', 'Minotauro → dragão'],
        ['combat', 'Combate · minotauro'],
        ['dragon', 'Combate · dragão'],
      ]) +
      toggle('movie', 'Renderizar também a animação MP4 · 480 × 480') +
      actions(['Modelar', 'Gerar no Blender', true], ['Importar', 'Importar referência']) +
      '<small>Blender 4.3+ · 96 quadros · 24 FPS. A prévia e os três arquivos verificados aparecem na galeria.</small>'
    );
  if (tab === 'Editar')
    return (
      grid(
        select('effect', 'Correção', [
          ['', 'Original'],
          ['cinema', 'Cinema'],
          ['light', 'Iluminar'],
          ['clean', 'Suavizar'],
          ['mono', 'Monocromático'],
        ]),
        select('fit', 'Enquadramento', [
          ['cover', 'Preencher'],
          ['contain', 'Ajustar'],
        ]),
        field('focus', 'Foco horizontal · 0–1', 'number'),
        ratio,
        field('frame', 'Quadro da miniatura (s)', 'number'),
        size,
      ) +
      grid(
        toggle('zoom', 'Zoom em imagens'),
        toggle('fade', 'Fade por cena'),
        toggle('mute', 'Silenciar origem'),
        toggle('denoise', 'Reduzir ruído'),
      ) +
      actions(
        ['Short', 'Short por áudio'],
        ['Silêncios', 'Cortar silêncios'],
        ['Ritmo', 'Sincronizar com música'],
        ['Separar', 'Extrair faixas de áudio'],
        'Miniatura',
        'Prévia',
      ) +
      '<details><summary>Retoque de imagem</summary>' +
      grid(field('color', 'Cor do fundo (#RRGGBB)'), field('tolerance', 'Tolerância · 0,01–1', 'number')) +
      select('background', 'Substituir por', [
        ['', 'Transparência'],
        ...gallery.filter((a) => a.image).map((a) => [a.id, a.name]),
      ]) +
      actions(['Fundo', 'Remover ou trocar fundo']) +
      grid(
        ...['x', 'y', 'w', 'h'].map((k, i) =>
          field(k, ['X', 'Y', 'Largura', 'Altura'][i] + ' (px)', 'number'),
        ),
      ) +
      actions(['Objeto', 'Corrigir retângulo']) +
      '</details>' +
      '<small>O Short e o corte de silêncios substituem a timeline com trechos da seleção. Use Desfazer para recuperar.</small>'
    );
  if (tab === 'Voz')
    return (
      prompt +
      grid(
        field('speed', 'Velocidade · 0,7–1,2', 'number'),
        field('expression', 'Estilo ElevenLabs · 0–1', 'number'),
        field('eleven', 'ID ElevenLabs opcional'),
        field('language', 'Idioma da tradução'),
      ) +
      '<small>Sem ID, a narração usa o Piper ou a voz nativa escolhida em Configurações → Voz.</small>' +
      actions(['Narrar', 'Narrar', true], ['Transcrever', 'Whisper'], 'Traduzir', 'srt', 'vtt') +
      grid(toggle('karaoke', 'Destaque progressivo'), field('font', 'Tamanho relativo (%)', 'number')) +
      '<small>Whisper transcreve a mídia selecionada. Tempos das palavras estimados por segmento.</small>'
    );
  if (tab === 'Gravar')
    return (
      '<p>' +
      e(
        games.length
          ? 'Em execução · ' + games.join(', ')
          : 'Escolha uma janela ou tela em Visão computacional após autorizar a captura.',
      ) +
      '</p>' +
      actions(['sources', 'Listar fontes e jogos']) +
      select('source', 'Fonte', [['', 'Escolher'], ...sources.map((s) => [s.id, s.name])]) +
      toggle('audio', 'Incluir áudio do sistema') +
      toggle('mic', 'Microfone em faixa separada') +
      toggle('autoShort', 'Montar Short ao finalizar') +
      actions([capture ? 'finish' : 'record', capture ? 'Parar gravação' : 'Gravar', true]) +
      '<h3>OBS Studio</h3><small>Use a cena ativa do OBS com suas faixas de microfone, jogo e Discord. Configure os canais e NVENC no OBS.</small>' +
      actions(
        recordingOBS ? ['OBS stop', 'Finalizar OBS'] : ['OBS start', 'Gravar com OBS'],
        replayOBS ? ['OBS end', 'Encerrar buffer'] : ['OBS buffer', 'Ativar replay'],
        ['OBS replay', 'Salvar replay'],
      )
    );
  if (tab === 'Integrações')
    return (
      '<small>' +
      e(hardware || 'Verificando hardware…') +
      '</small>' +
      actions(['workflow', 'Fluxo ComfyUI · JSON API'], ['blender', 'Localizar Blender']) +
      '<small>ComfyUI · 8188 / Whisper.cpp · 8080 / OBS · 4455. Use modelos quantizados no ComfyUI para 6 GB de VRAM.</small>' +
      field('checkpoint', 'Checkpoint SD 1.5 · arquivo opcional') +
      field('endpoint', 'URL da API de geração') +
      select('service', 'Credencial', [
        ['obs', 'OBS'],
        ['eleven', 'ElevenLabs'],
        ['api', 'API de geração'],
      ]) +
      '<label>Senha ou chave<input type="password" autocomplete="off" data-secret></label>' +
      actions(['key', 'Salvar no cofre']) +
      select('sound', 'Áudio para o fluxo de animação', [
        ['', 'Sem áudio'],
        ...gallery.filter((a) => a.audio).map((a) => [a.id, a.name]),
      ])
    );
  return (
    grid(
      select('format', 'Arquivo', ['mp4', 'webm', 'mkv', 'png', 'jpg', 'webp']),
      select('codec', 'MP4 e MKV', [
        ['h264', 'H.264'],
        ['hevc', 'H.265'],
      ]),
      size,
      ratio,
      select('fps', 'FPS', [24, 30, 60]),
      select('mode', 'Perfil', [
        ['fast', 'Desempenho'],
        ['balanced', 'Equilibrado'],
        ['quality', 'Qualidade máxima'],
      ]),
      field('kbps', 'Bitrate (kb/s)', 'number'),
      field('mb', 'Meta aproximada (MB)', 'number'),
    ) +
    toggle('gpu', 'Usar NVENC quando disponível') +
    actions(['Renderizar', 'Exportar para galeria', true], ['save', 'Salvar seleção como…']) +
    '<small>WebM usa VP9. Imagens usam o quadro selecionado em Editar. A meta de tamanho tem prioridade sobre o bitrate.</small>'
  );
}

function timeline(key) {
  const rows = p[key];
  const fields =
    key === 'clips'
      ? ['start', 'duration', 'caption']
      : key === 'tracks'
        ? ['start', 'volume']
        : ['start', 'end', 'text'];
  const names = {
    start: key === 'clips' ? 'Corte (s)' : 'Início (s)',
    duration: 'Duração (s)',
    caption: 'Legenda',
    end: 'Fim (s)',
    volume: 'Volume · 0–2',
    text: 'Texto',
  };
  return rows
    .map(
      (row, i) =>
        '<div class="st-row" data-list="' +
        key +
        '" data-index="' +
        i +
        '"><strong>' +
        e(asset(row.id)?.name || 'Legenda ' + (i + 1)) +
        '</strong>' +
        fields
          .map(
            (k) =>
              '<label>' +
              names[k] +
              '<input data-edit="' +
              k +
              '" ' +
              (['caption', 'text'].includes(k) ? '' : 'type="number" min="0" step=".01"') +
              ' value="' +
              e(String(row[k] ?? '')) +
              '"></label>',
          )
          .join('') +
        '<div class="st-actions">' +
        (key === 'clips' ? button('up', '↑') + button('down', '↓') + button('Refazer ' + i, 'Refazer') : '') +
        button('remove', 'Remover') +
        '</div></div>',
    )
    .join('');
}
function preview() {
  const a = selected();
  if (!a)
    return '<div class="st-guide"><div data-mascot></div><strong>Comece com uma descrição ou importe uma mídia</strong></div>';
  if (a.ext === 'glb') return '<div class="st-model"></div>';
  if (!a.visual && !a.audio) return '<div>' + e(a.name) + actions(['save', 'Salvar como…']) + '</div>';
  const tag = a.image ? 'img' : a.visual ? 'video' : 'audio';
  return '<' + tag + ' controls preload="metadata" src="' + url(a.id) + '"></' + tag + '>';
}
export function mountStudio(root, context) {
  let live = true;
  let disposeModel;
  const tabs = ['Criar', 'Editar', 'Voz', 'Gravar', '3D', 'Exportar', 'Integrações'];
  if (!context.native) {
    root.innerHTML =
      '<div class="workspace"><h1>Creative Studio</h1><p>Abra o aplicativo Windows para usar o estúdio local.</p></div>';
    return () => {};
  }
  function draw() {
    if (!live) return;
    disposeModel?.();
    disposeModel = null;
    mascot?.dispose();
    mascot = null;
    root.innerHTML =
      '<div class="workspace st"><header><h1>' +
      icon('spark', 23) +
      ' Creative Studio</h1><select aria-label="Projetos" data-project>' +
      state.projects
        .map(
          (item, i) =>
            '<option value="' +
            i +
            '" ' +
            (i === state.index ? 'selected' : '') +
            '>' +
            e(item.name) +
            '</option>',
        )
        .join('') +
      '</select>' +
      actions(['new', 'Novo'], ['Importar', 'Importar mídia', true]) +
      '</header>' +
      '<div class="st-progress"><span role="status"></span><progress max="100"></progress>' +
      button('stop', 'Interromper') +
      '</div>' +
      '<nav>' +
      tabs.map((t) => button('tab ' + t, t, t === tab)).join('') +
      '</nav>' +
      '<div class="st-columns"><section class="card st-view"><div class="st-screen">' +
      preview() +
      '</div>' +
      '<div class="st-selection">' +
      e(selected()?.name || 'Galeria') +
      actions(['add', '+ Timeline'], ['clear', 'Desmarcar'], ['save', 'Salvar como…']) +
      '</div>' +
      '<div class="st-gallery">' +
      gallery
        .map(
          (a) =>
            '<button data-item="' +
            a.id +
            '" aria-pressed="' +
            (a.id === p.selected) +
            '">' +
            (a.image
              ? '<img loading="lazy" src="' + url(a.id) + '">'
              : '<b>' + e(a.ext.toUpperCase()) + '</b>') +
            '<span>' +
            e(a.name) +
            '</span></button>',
        )
        .join('') +
      '</div></section>' +
      '<section class="card st-panel">' +
      panel() +
      '</section></div>' +
      '<section class="card st-timeline"><header><h2>Timeline · ' +
      fixed(total()) +
      ' s</h2>' +
      field('name', 'Projeto') +
      actions(['undo', 'Desfazer'], ['Prévia', 'Gerar prévia'], ['Renderizar', 'Exportar', true]) +
      '</header>' +
      '<div class="st-strip">' +
      p.clips
        .map(
          (c) =>
            '<button data-item="' +
            c.id +
            '" style="flex:' +
            Number(c.duration) +
            '">' +
            e(asset(c.id)?.name || 'Cena') +
            ' · ' +
            fixed(c.duration) +
            ' s</button>',
        )
        .join('') +
      '</div>' +
      '<h3>Vídeo e imagens</h3>' +
      timeline('clips') +
      '<h3>Áudio e narração</h3>' +
      timeline('tracks') +
      '<h3>Legendas · ' +
      (p.cues.length ? 'Transcrição' : 'Por cena') +
      '</h3>' +
      timeline('cues') +
      actions(['cue', 'Adicionar legenda'], ['clearCues', 'Usar legendas das cenas']) +
      '<details><summary>Histórico · ' +
      p.history.length +
      '</summary>' +
      p.history
        .map((h, i) => button('restore ' + i, h.time + ' · ' + h.data.clips.length + ' cenas'))
        .join('') +
      '</details></section></div>';
    const model = root.querySelector('.st-model');
    if (model) disposeModel = viewModel(model, url(p.selected));
    const host = root.querySelector('[data-mascot]');
    if (host) mascot = mountMascot(host, { ...context.settings.mascot, quality: 'low' });
    report();
  }
  refresh = draw;
  report = () => {
    const span = root.querySelector('.st-progress span');
    if (!live || !span) return;
    span.textContent =
      (capture || recordingOBS ? '● Gravando · ' : '') +
      status +
      (queue.length ? ' · ' + queue.length + ' na fila' : '');
    root.querySelector('progress').value = progress;
  };
  function change(event) {
    const el = event.target;
    if (el.matches('[data-project]')) {
      if (active || capture) {
        draw();
        return notice('Aguarde o fim do trabalho.', true);
      }
      state.index = Number(el.value);
      p = state.projects[state.index];
      draw();
    } else if (el.dataset.key) {
      const key = el.dataset.key;
      p[key] =
        el.type === 'checkbox'
          ? el.checked
          : el.type === 'number' && el.value !== ''
            ? Number(el.value)
            : el.value;
      if (key === 'engine' || key === 'name') draw();
    } else if (el.dataset.edit) {
      checkpoint();
      const row = el.closest('[data-list]');
      const item = p[row.dataset.list][+row.dataset.index];
      item[el.dataset.edit] =
        el.type === 'number'
          ? Math.max(el.dataset.edit === 'duration' ? 0.1 : 0, Number(el.value))
          : el.value;
      draw();
    }
    save();
  }
  async function click(event) {
    const target = event.target.closest('button');
    if (!target) return;
    const action = target.dataset.action || '';
    if (active && ['new', 'undo', 'remove', 'add', 'up', 'down', 'cue', 'clearCues'].includes(action))
      throw new Error('Aguarde a tarefa atual.');
    if (target.dataset.item) p.selected = target.dataset.item;
    else if (action.startsWith('tab ')) tab = action.slice(4);
    else if (action === 'stop') await call('stop');
    else if (action === 'record') return record();
    else if (action === 'finish') {
      if (capture?.state === 'recording') capture.stop();
      return;
    } else if (action === 'sources') {
      sources = await api.invoke('vision:sources');
      games = (await api.invoke('system:games:list')).games.filter((g) => g.running).map((g) => g.name);
    } else if (action === 'save') {
      if (!p.selected) throw new Error('Selecione um arquivo.');
      return call('save', { id: p.selected });
    } else if (action === 'key') {
      await call('key', {
        service: p.service || 'obs',
        endpoint: p.endpoint,
        secret: root.querySelector('[data-secret]').value,
      });
      notice('Cofre atualizado.');
    } else if (['workflow', 'blender'].includes(action)) {
      await call(action);
      await reload();
    } else if (action === 'clear') p.selected = '';
    else if (action === 'new') {
      if (active || capture) throw new Error('Aguarde o fim do trabalho.');
      state.projects.push(defaults());
      state.index = state.projects.length - 1;
      p = state.projects[state.index];
    } else if (action === 'undo' || action.startsWith('restore ')) {
      const entry = p.history.splice(0, Number(action.split(' ')[1] || 0) + 1).at(-1);
      if (entry) Object.assign(p, entry.data);
    } else if (['up', 'down', 'remove', 'add', 'cue', 'clearCues'].includes(action)) {
      checkpoint();
      if (action === 'add') append(selected());
      else if (action === 'cue') p.cues.push({ start: 0, end: 2, text: '' });
      else if (action === 'clearCues') p.cues = [];
      else {
        const row = target.closest('[data-list]');
        const list = p[row.dataset.list];
        const i = +row.dataset.index;
        const j = i + (action === 'up' ? -1 : 1);
        if (action === 'remove') list.splice(i, 1);
        else if (list[j]) [list[i], list[j]] = [list[j], list[i]];
      }
    } else if (action) return enqueue(action);
    save();
    draw();
  }
  const onClick = (event) => click(event).catch((err) => notice(err.message, true));
  root.addEventListener('click', onClick);
  root.addEventListener('change', change);
  draw();
  void reload()
    .then(draw)
    .catch((err) => notice(err.message, true));
  void api
    .invoke('system:telemetry')
    .then((info) => {
      hardware = [
        info.cpu.name,
        Math.round(info.memory.total / 2 ** 30) + ' GB RAM',
        ...info.gpu.map(
          (g) => g.name + (g.memoryTotal ? ' · ' + Math.round(g.memoryTotal / 2 ** 30) + ' GB VRAM' : ''),
        ),
      ].join(' · ');
      if (tab === 'Integrações') draw();
    })
    .catch(() => {
      hardware = 'Telemetria indisponível';
    });
  return () => {
    live = false;
    root.removeEventListener('click', onClick);
    root.removeEventListener('change', change);
    disposeModel?.();
    disposeModel = null;
    mascot?.dispose();
    mascot = null;
    refresh = report = () => {};
  };
}
