import { mountMascot } from './mascot.js';
import { mountVoiceLibrary } from './ui-voice-library.js';
import { applyTheme, cleanTheme, defaultMascot, defaultPersonality, defaultVoice, themePresets } from './ui-preferences.js';
import { downloadJson, escapeHtml as e, formValue, icon, makeOptions, makeRange, makeToggle } from './ui-utils.js';

const mascotColors = { armor: 'Armadura', accent: 'Acabamento', eyes: 'Olhos', emblem: 'Emblema', light: 'Iluminação' };
const themeColors = {
  primary: 'Cor principal', secondary: 'Cor secundária', bg: 'Plano de fundo', surface: 'Superfícies', raised: 'Superfícies elevadas',
  menu: 'Menus', button: 'Botões', icon: 'Ícones', text: 'Texto', muted: 'Texto secundário', border: 'Bordas',
  mascotColor: 'Mascote', light: 'Iluminação',
};
const profiles = [
  ['professional', 'Profissional'], ['casual', 'Casual'], ['gamer', 'Gamer'], ['sarcastic', 'Sarcástico'],
  ['futuristic', 'Futurista'], ['friendly', 'Amigável'], ['objective', 'Objetivo'], ['custom', 'Personalizado'],
];
const screenModes = [
  ['fixed', 'Permanecer no lugar'], ['follow', 'Acompanhar cursor'], ['roam', 'Passear entre monitores'],
  ['taskbar', 'Repousar junto à barra de tarefas'], ['window', 'Repousar na janela ativa'], ['sleep', 'Dormir'],
];
const tabs = [
  ['start', 'Primeiros passos', 'logo'], ['ai', 'Inteligência artificial', 'spark'], ['voice', 'Voz', 'mic'],
  ['personality', 'Personalidade', 'chat'], ['privacy', 'Privacidade', 'shield'], ['display', 'Exibição', 'monitor'],
];
let currentTab;

function field(name, title, value, attributes = '') {
  return `<label class="field"><span>${e(title)}</span><input name="${e(name)}" value="${e(value)}" ${attributes}></label>`;
}

function select(name, title, choices, value, attributes = '') {
  return `<label class="field"><span>${e(title)}</span><select name="${e(name)}" ${attributes}>${makeOptions(choices, value)}</select></label>`;
}

function textArea(name, title, value, attributes = '') {
  return `<label class="field"><span>${e(title)}</span><textarea name="${e(name)}" rows="3" ${attributes}>${e(value)}</textarea></label>`;
}

function colors(labels, values) {
  return Object.entries(labels).map(([key, title]) => {
    const allowed = /^#[a-f\d]{6}$/i.test(values[key]) ? values[key] : '#999999';
    return `<label class="color-option"><input type="color" name="${e(key)}" value="${e(allowed)}"><span>${e(title)} <small>${e(allowed.toUpperCase())}</small></span></label>`;
  }).join('');
}

function updateColorLabel(input) {
  const label = input.closest('.color-option')?.querySelector('small');
  if (label) label.textContent = input.value.toUpperCase();
}

function bindRanges(root) {
  root.querySelectorAll('input[type=range]').forEach((input) => input.addEventListener('input', () => {
    const output = input.closest('label')?.querySelector('output');
    if (output) output.value = input.value;
  }));
}

function page(title, description, controls = '') {
  return `<header class="page-heading"><div><h1>${title}</h1><p>${description}</p></div>${controls}</header>`;
}

function card(title, description, content, className = '') {
  return `<section class="card preference-card ${className}"><header><h2>${title}</h2>${description ? `<p>${description}</p>` : ''}</header>${content}</section>`;
}

function saveButton(label = 'Salvar alterações') {
  return `<button type="submit" class="button primary">${icon('check', 17)} ${label}</button>`;
}

function run(context, action) {
  return async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = event.submitter;
    if (submit) submit.disabled = true;
    try {
      await action(form, event);
    } catch (error) {
      context.notify(error.message, true);
    } finally {
      if (submit?.isConnected) submit.disabled = false;
    }
  };
}

function mountTheme(root, context) {
  let draft = { ...context.settings.theme };
  let dirty = false;
  const colorFile = 'astras-tema.json';
  root.innerHTML = `<div class="workspace preferences-workspace">
    ${page('Aparência', 'Personalize a interface e acompanhe cada alteração em tempo real.', `<div class="heading-actions"><input type="file" data-theme-file accept=".json,application/json" hidden><button type="button" class="button ghost" data-import-theme>${icon('import', 16)} Importar</button><button type="button" class="button ghost" data-export-theme>${icon('export', 16)} Exportar</button></div>`)}
    <div class="editor-grid">
      <div class="editor-preview">
        ${card('Temas', '', `<div class="theme-swatches">${Object.entries(themePresets).map(([id, item]) => `<button type="button" class="theme-swatch" data-theme-preset="${id}" style="--swatch-bg:${item.bg};--swatch-accent:${item.primary};--swatch-surface:${item.surface}"><span><i></i><i></i><i></i></span><strong>${e(item.name)}</strong></button>`).join('')}</div>`)}
        ${card('Prévia', '', `<div class="theme-demo"><span class="section-icon">${icon('spark', 19)}</span><div><strong>A.S.T.R.A.S.</strong><p>Visualização do tema ativo</p></div><button type="button" class="button primary" data-test-sound>${icon('volume', 17)} Testar som</button></div>`)}
      </div>
      <form class="editor-form" data-theme-form></form>
    </div>
  </div>`;
  const form = root.querySelector('[data-theme-form]');
  function renderInputs() {
    form.innerHTML = `
      ${card('Cores', '', `<div class="color-grid">${colors(themeColors, draft)}</div>`)}
      ${card('Estilo', '', `<div class="field-grid">${field('name', 'Nome do tema', draft.name, 'maxlength="42"')}${select('font', 'Fonte', ['Sistema', 'Humanista', 'Editorial', 'Monoespaçada'].map((name) => [name, name]), draft.font)}${select('background', 'Plano de fundo', [['gradiente', 'Gradiente'], ['sólido', 'Sólido'], ['xadrez', 'Grade']], draft.background)}${makeRange('opacity', 'Opacidade (%)', draft.opacity, 60, 100)}${makeRange('blur', 'Desfoque', draft.blur, 0, 42)}${makeRange('radius', 'Arredondamento', draft.radius, 0, 28)}${makeRange('size', 'Escala da interface (%)', draft.size, 86, 118)}</div>
        ${makeToggle('animations', 'Animações da interface', draft.animations)}
        ${makeToggle('sounds', 'Sons de interação', draft.sounds)}`)}
      <div class="form-actions"><button type="button" class="button ghost" data-theme-revert>${icon('reset', 16)} Desfazer prévia</button>${saveButton('Salvar tema')}</div>`;
    bindRanges(form);
    form.querySelector('[data-theme-revert]').addEventListener('click', () => {
      draft = { ...context.settings.theme };
      dirty = false;
      applyTheme(draft);
      renderInputs();
    });
  }
  function preview(next) {
    draft = cleanTheme(next);
    dirty = true;
    applyTheme(draft);
  }
  renderInputs();
  form.addEventListener('input', (event) => {
    const input = event.target;
    if (!Object.hasOwn(draft, input.name)) return;
    if (input.type === 'color') updateColorLabel(input);
    const value = input.type === 'checkbox' ? input.checked : input.type === 'range' ? Number(input.value) : input.value;
    preview({ ...draft, [input.name]: value });
  });
  root.querySelectorAll('[data-theme-preset]').forEach((button) => button.addEventListener('click', () => {
    preview(themePresets[button.dataset.themePreset]);
    renderInputs();
  }));
  const fileInput = root.querySelector('[data-theme-file]');
  root.querySelector('[data-import-theme]').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    try {
      if (file.size > 24 * 1024) throw new Error('O arquivo de tema excede 24 KB.');
      const parsed = JSON.parse(await file.text());
      if (parsed?.type !== 'astras-theme' || parsed.version !== 1 || typeof parsed.theme?.primary !== 'string') {
        throw new Error('Um tema deve ser um arquivo JSON exportado pelo A.S.T.R.A.S.');
      }
      preview(parsed.theme);
      renderInputs();
      context.notify('Tema importado para prévia.');
    } catch (error) { context.notify(error.message, true); }
    finally { fileInput.value = ''; }
  });
  root.querySelector('[data-export-theme]').addEventListener('click', () => downloadJson(colorFile, { type: 'astras-theme', version: 1, theme: draft }));
  root.querySelector('[data-test-sound]').addEventListener('click', async () => {
    try {
      const audio = new AudioContext();
      await audio.resume();
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      gain.gain.value = 0.09;
      tone.frequency.setValueAtTime(480, audio.currentTime);
      tone.frequency.exponentialRampToValueAtTime(760, audio.currentTime + 0.11);
      gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.17);
      tone.connect(gain).connect(audio.destination);
      tone.start();
      tone.stop(audio.currentTime + 0.18);
      tone.addEventListener('ended', () => void audio.close());
    } catch (error) { context.notify(error.message, true); }
  });
  form.addEventListener('submit', run(context, async () => {
    const current = context.settings;
    const mascot = { ...current.mascot };
    if (current.theme.mascotColor !== draft.mascotColor) mascot.armor = draft.mascotColor;
    if (current.theme.light !== draft.light) mascot.light = draft.light;
    await context.updateSettings({ theme: draft, mascot });
    dirty = false;
    if (context.native) void context.api.invoke('overlay:visual', { appearance: mascot }).catch(() => {});
    context.notify('Tema salvo.');
  }));
  return () => { if (dirty) applyTheme(context.settings.theme); };
}

function mountMascotEditor(root, context) {
  let draft = { ...context.settings.mascot };
  const overlay = context.settings.overlay;
  const motionList = [
    ['hover', 'Flutuar'], ['wave', 'Cumprimentar'], ['walk', 'Andar'], ['run', 'Correr'],
    ['flight', 'Voar'], ['sit', 'Sentar'], ['rest', 'Descansar'], ['sleep', 'Dormir'],
  ];
  root.innerHTML = `<div class="workspace preferences-workspace">
    ${page('Mascote', 'Controle a aparência, os movimentos e a presença do mascote 3D.')}
    <div class="editor-grid mascot-editor-grid">
      <div class="editor-preview">
        <section class="card mascot-preview">
          <div class="mascot-preview-grid" aria-hidden="true"></div>
          <div class="mascot-preview-header"><span><i class="status-dot"></i> Modelo 3D</span><button class="icon-button" type="button" data-mascot-reset title="Restaurar aparência" aria-label="Restaurar aparência">${icon('reset', 17)}</button></div>
          <div class="mascot-editor-canvas" data-mascot-canvas></div>
          <div class="motion-links">${motionList.map(([id, label]) => `<button type="button" class="button ghost" data-motion="${id}">${label}</button>`).join('')}</div>
        </section>
        ${card('Importar modelo', 'Experimente um GLB integrado de até 32 MiB nesta prévia.', `<div class="form-actions">
          <input type="file" accept=".glb,model/gltf-binary" data-mascot-file hidden>
          <button class="button ghost" type="button" data-mascot-import>${icon('import', 16)} Selecionar GLB</button>
          <button class="button ghost" type="button" data-mascot-official disabled>Usar modelo oficial</button>
        </div>`)}
        ${card('Mascote na área de trabalho', 'No mascote, abra Opções → Conversar. Mantenha os cliques habilitados para acessar o menu.', `<form data-overlay-form>
          ${makeToggle('enabled', 'Exibir na área de trabalho', overlay.enabled)}
          ${makeToggle('alwaysOnTop', 'Manter em primeiro plano', overlay.alwaysOnTop)}
          ${makeToggle('clickThrough', 'Permitir cliques através do mascote', overlay.clickThrough)}
          ${makeToggle('autoHideGaming', 'Ocultar durante jogos', overlay.autoHideGaming)}
          ${select('behavior', 'Comportamento', screenModes, draft.behavior || defaultMascot.behavior)}
          <div class="form-actions">${saveButton('Aplicar janela')}</div>
        </form>`)}
      </div>
      <form class="editor-form" data-mascot-form></form>
    </div>
  </div>`;
  const instance = mountMascot(root.querySelector('[data-mascot-canvas]'), { ...draft, personality: context.settings.personality });
  context.setMascotStateHandler((state) => instance.setState(state));
  const picker = root.querySelector('[data-mascot-file]');
  const importButton = root.querySelector('[data-mascot-import]');
  const officialButton = root.querySelector('[data-mascot-official]');
  importButton.addEventListener('click', () => picker.click());
  picker.addEventListener('change', async () => {
    const [file] = picker.files ?? [];
    if (!file) return;
    importButton.disabled = true;
    officialButton.disabled = true;
    try {
      await instance.loadModel(file);
      context.notify('Modelo carregado na prévia.');
    } catch (error) {
      context.notify(error.message, true);
    } finally {
      picker.value = '';
      importButton.disabled = false;
      officialButton.disabled = false;
    }
  });
  officialButton.addEventListener('click', async () => {
    officialButton.disabled = true;
    importButton.disabled = true;
    try {
      await instance.loadModel();
      context.notify('Modelo oficial carregado.');
    } catch (error) {
      context.notify(error.message, true);
      officialButton.disabled = false;
    } finally {
      importButton.disabled = false;
    }
  });
  const form = root.querySelector('[data-mascot-form]');
  function renderForm() {
    form.innerHTML = `
      ${card('Materiais', '', `<div class="color-grid">${colors(mascotColors, draft)}</div><div class="field-grid">${makeRange('glow', 'Intensidade emissiva', draft.glow, 0, 3, 0.05)}${makeRange('reflection', 'Reflexos', draft.reflection, 0, 2, 0.05)}</div>`)}
      ${card('Movimento e qualidade', '', `<div class="field-grid">
        ${makeRange('scale', 'Tamanho', draft.scale, 0.5, 1.35, 0.05)}
        ${makeRange('speed', 'Velocidade', draft.speed, 0.25, 3, 0.05)}
        ${makeRange('fps', 'Limite de FPS', draft.fps, 12, 60)}
        ${select('quality', 'Qualidade gráfica', [['low', 'Econômica'], ['balanced', 'Equilibrada'], ['high', 'Alta']], draft.quality)}
      </div>${makeToggle('particles', 'Partículas', draft.particles)}${makeToggle('spontaneous', 'Movimentos espontâneos', draft.spontaneous)}`)}
      <div class="form-actions">${saveButton('Salvar mascote')}</div>`;
    bindRanges(form);
  }
  renderForm();
  form.addEventListener('input', (event) => {
    const input = event.target;
    if (!Object.hasOwn(draft, input.name)) return;
    if (input.type === 'color') updateColorLabel(input);
    const value = input.type === 'checkbox' ? input.checked : input.type === 'range' ? Number(input.value) : input.value;
    draft[input.name] = value;
    instance.setAppearance(draft);
  });
  root.querySelector('[data-mascot-reset]').addEventListener('click', () => {
    draft = { ...defaultMascot, behavior: draft.behavior };
    instance.setAppearance(draft);
    renderForm();
  });
  root.querySelectorAll('[data-motion]').forEach((button) => button.addEventListener('click', () => {
    instance.playMotion(button.dataset.motion);
    if (context.native) void context.api.invoke('overlay:visual', { motion: button.dataset.motion }).catch(() => {});
  }));
  form.addEventListener('submit', run(context, async () => {
    await context.updateSettings({ mascot: draft });
    if (context.native) await context.api.invoke('overlay:visual', { appearance: draft });
    context.notify('Mascote salvo.');
  }));
  root.querySelector('[data-overlay-form]').addEventListener('submit', run(context, async (overlayForm) => {
    if (!context.native) throw new Error('A janela independente está disponível no aplicativo desktop.');
    const overlayUpdate = Object.fromEntries(['enabled', 'alwaysOnTop', 'clickThrough', 'autoHideGaming'].map((key) => [key, overlayForm.elements[key].checked]));
    draft.behavior = formValue(overlayForm, 'behavior');
    await context.api.invoke('desktop:overlay', overlayUpdate);
    await context.updateSettings({ overlay: overlayUpdate, mascot: draft });
    await context.api.invoke('overlay:visual', { appearance: draft, behavior: draft.behavior });
    context.notify('Janela do mascote configurada.');
  }));
  return () => instance.dispose();
}

function startupPanel(pane, context, show) {
  pane.innerHTML = card('Configuração inicial', 'Ajuste o assistente para o seu uso. Todas as opções podem ser alteradas depois.', `
    <form data-setup-form class="stack">
      ${field('userName', 'Como você quer ser chamado?', context.settings.userName, 'maxlength="80" autocomplete="given-name" placeholder="Seu nome"')}
      ${makeToggle('voiceEnabled', 'Habilitar comandos por voz', context.settings.voiceEnabled, 'A escuta começa pelo atalho ou botão de microfone.')}
      ${makeToggle('rememberHistory', 'Salvar histórico de conversas', context.settings.rememberHistory, 'Mantém o histórico neste computador entre sessões.')}
      ${context.native ? makeToggle('launchAtLogin', 'Iniciar com o Windows', context.settings.launchAtLogin, 'Disponível na instalação para Windows.') : ''}
      <div class="setup-tiles">
        ${[['ai', 'spark', 'Conectar IA'], ['voice', 'mic', 'Selecionar voz'], ['theme', 'palette', 'Escolher aparência'], ['mascot', 'robot', 'Configurar mascote']].map(([id, glyph, label]) => `<button type="button" class="button ghost" data-setup-link="${id}">${icon(glyph, 17)} ${label} ${icon('arrow', 14)}</button>`).join('')}
      </div>
      <div class="form-actions">${saveButton(context.settings.setupComplete ? 'Salvar preferências' : 'Concluir configuração')}</div>
    </form>`);
  pane.querySelectorAll('[data-setup-link]').forEach((button) => button.addEventListener('click', () => {
    if (['theme', 'mascot'].includes(button.dataset.setupLink)) context.go(button.dataset.setupLink);
    else show(button.dataset.setupLink);
  }));
  pane.querySelector('[data-setup-form]').addEventListener('submit', run(context, async (form) => {
    await context.updateSettings({
      setupComplete: true,
      userName: formValue(form, 'userName').trim(),
      voiceEnabled: form.elements.voiceEnabled.checked,
      rememberHistory: form.elements.rememberHistory.checked,
      ...(context.native && { launchAtLogin: form.elements.launchAtLogin.checked }),
    });
    context.notify('Configuração inicial concluída.');
  }));
}

async function aiPanel(pane, context, current) {
  const providers = context.providers.length ? context.providers : await context.loadProviders();
  if (!current()) return;
  if (!providers.length) {
    pane.innerHTML = card('Inteligência artificial', 'Abra o aplicativo desktop para configurar um provedor.', `<button type="button" class="button ghost" data-ai-refresh>${icon('reset', 16)} Atualizar provedores</button>`);
    pane.querySelector('[data-ai-refresh]').addEventListener('click', () => void aiPanel(pane, context, current));
    return;
  }
  function draw(selectedId) {
    const active = providers.find((item) => item.id === selectedId) ?? providers[0];
    const suggested = active.models ?? [];
    const setting = context.settings;
    pane.innerHTML = card('Provedor de IA', 'Use a conta do seu provedor ou conecte a uma instância local do Ollama.', `
      <form data-ai-form class="stack">
        <div class="field-grid">
          ${select('provider', 'Provedor', providers.map((item) => [item.id, item.name]), active.id)}
          ${field('model', 'Identificador do modelo', setting.provider === active.id ? setting.model || active.defaultModel : active.defaultModel, 'list="models" maxlength="180" autocomplete="off"')}
          <datalist id="models">${suggested.map((model) => `<option value="${e(model)}"></option>`).join('')}</datalist>
        </div>
        ${!active.keyRequired ? field('localEndpoint', 'Endereço local', setting.provider === active.id ? setting.localEndpoint || active.defaultEndpoint : active.defaultEndpoint, 'autocomplete="off" maxlength="220"') : ''}
        ${makeToggle('autoModel', 'Selecionar modelo automaticamente', setting.autoModel, 'Pode optar por outro modelo do mesmo provedor conforme o conteúdo.')}
        <div class="form-actions">
          <button class="button ghost" type="button" data-ai-check>${icon('plug', 16)} Testar conexão</button>
          ${saveButton('Salvar provedor')}
        </div>
      </form>
      ${active.keyRequired ? `<form data-key-form class="stack credentials-form">
        <div class="credential-state"><span>${icon('shield', 18)} Armazenamento de credencial</span><strong>${active.configured ? 'Chave salva' : 'Sem chave'}</strong></div>
        ${field('key', 'Chave de API', '', 'type="password" autocomplete="new-password" maxlength="512" required')}
        <div class="form-actions">${active.configured ? `<button type="button" class="button ghost" data-remove-key>Remover chave</button>` : ''}${saveButton('Salvar chave')}</div>
      </form>` : ''}`);
    const form = pane.querySelector('[data-ai-form]');
    form.elements.provider.addEventListener('change', () => draw(formValue(form, 'provider')));
    const save = async () => {
      await context.updateSettings({
        provider: active.id,
        model: formValue(form, 'model').trim(),
        localEndpoint: formValue(form, 'localEndpoint').trim() || setting.localEndpoint,
        autoModel: form.elements.autoModel.checked,
      });
      await context.loadProviders();
    };
    form.addEventListener('submit', run(context, async () => {
      await save();
      context.notify('Provedor salvo.');
    }));
    pane.querySelector('[data-ai-check]').addEventListener('click', async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await save();
        const result = await context.api.invoke('ai:check', { provider: active.id });
        if (result?.ok !== true) throw new Error('O provedor recusou a conexão.');
        context.notify('Conexão com o provedor confirmada.');
      } catch (error) { context.notify(error.message, true); }
      finally { button.disabled = false; }
    });
    pane.querySelector('[data-key-form]')?.addEventListener('submit', run(context, async (keyForm) => {
      await context.api.invoke('ai:credential', { provider: active.id, key: formValue(keyForm, 'key').trim() });
      await context.loadProviders();
      context.notify('Chave salva com proteção do sistema.');
      if (current()) void aiPanel(pane, context, current);
    }));
    pane.querySelector('[data-remove-key]')?.addEventListener('click', async () => {
      if (!window.confirm(`Remover a chave de ${active.name} deste computador?`)) return;
      try {
        await context.api.invoke('ai:credential', { provider: active.id, key: '' });
        await context.loadProviders();
        context.notify('Chave removida.');
        if (current()) void aiPanel(pane, context, current);
      } catch (error) { context.notify(error.message, true); }
    });
  }
  draw(context.settings.provider);
}

async function voicePanel(pane, context, current) {
  let devices = {};
  try { devices = await context.voice.list() || {}; } catch { /* No devices exposed to this runtime. */ }
  if (!current()) return;
  const settings = context.settings.voice;
  const voiceDevices = (deviceList) => Array.isArray(deviceList) ? deviceList : deviceList?.voices ?? [];
  const voiceOptions = (deviceList) => [['', 'Voz padrão do sistema'], ...voiceDevices(deviceList).map((item) => [
    item.id, [item.name, item.lang || item.locale, item.id?.startsWith('piper:') ? 'Piper' : ''].filter(Boolean).join(' · '),
  ])];
  const microphones = (devices.microphones ?? []).map((item) => [item.id, item.name]);
  const outputs = (devices.outputs ?? []).map((item) => [item.id, item.name]);
  pane.innerHTML = card('Voz e microfone', 'No mascote, abra Opções → Conversar. No aplicativo, use Ctrl + Shift + Espaço.', `
    <form data-voice-form class="stack">
      ${makeToggle('voiceEnabled', 'Permitir escuta', context.settings.voiceEnabled)}
      ${makeToggle('continuous', 'Escuta contínua durante a sessão', settings.continuous, 'Liga quando você inicia a escuta e permanece ativa até ser interrompida.')}
      ${makeToggle('requireWakeWord', 'Exigir palavra de ativação na escuta contínua', settings.requireWakeWord)}
      ${makeToggle('autoSpeak', 'Falar respostas automaticamente', settings.autoSpeak)}
      ${makeToggle('allowNetworkRecognition', 'Permitir reconhecimento pelo navegador', settings.allowNetworkRecognition, 'Quando o reconhecimento local estiver indisponível, o navegador poderá enviar áudio ao seu serviço de voz.')}
      <div class="field-grid">
        ${field('wakeWord', 'Palavra de ativação', settings.wakeWord || defaultVoice.wakeWord, 'maxlength="36" autocomplete="off"')}
        ${select('voiceId', 'Voz de síntese', voiceOptions(devices), settings.voiceId)}
        <button type="button" class="button ghost" data-library-jump>Biblioteca de vozes · Ouvir amostras e importar</button>
        ${select('agreement', 'Concordância nas respostas', [['auto', 'Automática pela voz'], ['feminine', 'Feminina'], ['masculine', 'Masculina'], ['neutral', 'Neutra']], settings.agreement || 'auto')}
        ${microphones.length ? select('microphoneId', 'Microfone', [['', 'Padrão do sistema'], ...microphones], settings.microphoneId) : ''}
        ${outputs.length ? select('outputId', 'Saída de áudio', [['', 'Padrão do sistema'], ...outputs], settings.outputId) : ''}
        ${makeRange('rate', 'Velocidade', settings.rate, 0.5, 2, 0.05)}
        ${makeRange('pitch', 'Tonalidade', settings.pitch, 0.5, 2, 0.05)}
        ${makeRange('volume', 'Volume', settings.volume, 0, 1, 0.05)}
      </div>
      <div class="form-actions">
        <button type="button" class="button ghost" data-command-help>${icon('help', 17)} Comandos do computador</button>
        <button type="button" class="button ghost" data-recognition-test>${icon('mic', 17)} Testar reconhecimento</button>
        <button type="button" class="button ghost" data-voice-preview>${icon('volume', 17)} Testar voz</button>
        ${saveButton('Salvar voz')}
      </div>
      <output class="voice-test-status" role="status" data-recognition-output hidden></output>
    </form>`) + '<div class="voice-settings-library" data-voice-library></div>';
  const form = pane.querySelector('[data-voice-form]');
  form.querySelector('[data-library-jump]').onclick = () => {
    pane.querySelector('[data-voice-library]').scrollIntoView({ block: 'start' });
  };
  const testButton = form.querySelector('[data-recognition-test]');
  const testOutput = form.querySelector('[data-recognition-output]');
  let testing = false;
  bindRanges(form);
  function getConfig() {
    return {
      voiceId: formValue(form, 'voiceId'), microphoneId: formValue(form, 'microphoneId'), outputId: formValue(form, 'outputId'),
      rate: Number(formValue(form, 'rate')), pitch: Number(formValue(form, 'pitch')), volume: Number(formValue(form, 'volume')),
      wakeWord: formValue(form, 'wakeWord').trim() || defaultVoice.wakeWord,
      autoSpeak: form.elements.autoSpeak.checked, continuous: form.elements.continuous.checked,
      requireWakeWord: form.elements.requireWakeWord.checked,
      allowNetworkRecognition: form.elements.allowNetworkRecognition.checked,
      agreement: formValue(form, 'agreement') || 'auto',
    };
  }
  async function refreshVoices() {
    const selected = form.elements.voiceId.value;
    devices = await context.voice.list() || devices;
    if (!current()) return;
    const options = voiceOptions(devices);
    form.elements.voiceId.innerHTML = makeOptions(options, options.some(([id]) => id === selected) ? selected : '');
  }
  const library = mountVoiceLibrary(pane.querySelector('[data-voice-library]'), context, {
    onChange: refreshVoices,
    selectVoice(id) {
      if (!Array.from(form.elements.voiceId.options).some((item) => item.value === id)) return false;
      form.elements.voiceId.value = id;
      return true;
    },
    beforePlayback: () => context.stopRecognitionTest?.(),
  });
  function reportTest(message, danger = false) {
    if (!current()) return;
    testOutput.textContent = message;
    testOutput.hidden = !message;
    testOutput.dataset.danger = String(danger);
  }
  function setTesting(next) {
    testing = next;
    if (current()) testButton.innerHTML = `${icon(next ? 'stop' : 'mic', 17)} ${next ? 'Parar teste' : 'Testar reconhecimento'}`;
  }
  testButton.addEventListener('click', async () => {
    if (testing) {
      await context.stopRecognitionTest?.();
      return;
    }
    if (!context.settings.voiceEnabled) {
      reportTest('Ative Permitir escuta e salve para testar o microfone.', true);
      form.elements.voiceEnabled.focus();
      return;
    }
    library.stopPlayback();
    reportTest('Preparando o microfone…');
    setTesting(true);
    try {
      await context.testRecognition(getConfig(), ({ type, text }) => {
        if (type === 'listening') {
          reportTest('Escutando uma frase em português (Brasil)…');
          return;
        }
        setTesting(false);
        reportTest(type === 'transcript' ? `Reconhecido: ${text}` : text || 'Teste encerrado.', type === 'error');
      });
    } catch (error) {
      setTesting(false);
      reportTest(error.message, true);
    }
  });
  form.addEventListener('submit', run(context, async () => {
    const voiceEnabled = form.elements.voiceEnabled.checked;
    if (!voiceEnabled) {
      await context.stopRecognitionTest?.();
      await context.voice.unlisten();
    }
    await context.updateSettings({ voice: getConfig(), voiceEnabled });
    context.notify('Preferências de voz salvas.');
  }));
  form.querySelector('[data-voice-preview]').addEventListener('click', () => {
    void (async () => {
      library.stopPlayback();
      await context.stopRecognitionTest?.();
      const config = getConfig();
      const voices = voiceDevices(devices);
      const inferred = voices.find((item) => item.id === config.voiceId)?.gender || '';
      const style = config.agreement === 'auto' ? inferred : config.agreement;
      const expression = { feminine: 'Estou pronta para ajudar.', female: 'Estou pronta para ajudar.', masculine: 'Estou pronto para ajudar.', male: 'Estou pronto para ajudar.' };
      await context.voice.speak(`Olá, eu sou o A.S.T.R.A.S. ${expression[style] || 'Estou aqui para ajudar.'}`, config);
    })().catch((error) => context.notify(error.message, true));
  });
  return () => {
    library.dispose();
    if (testing) void context.stopRecognitionTest?.();
  };
}

function personalityPanel(pane, context) {
  const settings = context.settings;
  const p = settings.personality ?? defaultPersonality;
  pane.innerHTML = card('Personalidade', 'Defina como o assistente conversa e qual contexto ele recebe.', `
    <form data-personality-form class="stack">
      <div class="field-grid">
        ${field('userName', 'Seu nome', settings.userName, 'maxlength="80"')}
        ${select('profile', 'Perfil', profiles, p.profile)}
        ${makeRange('humor', 'Humor', p.humor, 0, 100)}
        ${makeRange('formality', 'Formalidade', p.formality, 0, 100)}
        ${makeRange('spontaneity', 'Espontaneidade', p.spontaneity, 0, 100)}
        ${select('responseLength', 'Tamanho das respostas', [['short', 'Curto'], ['medium', 'Médio'], ['long', 'Detalhado']], p.responseLength)}
        ${select('frequency', 'Interações do mascote', [['rare', 'Raras'], ['normal', 'Normais'], ['frequent', 'Frequentes']], p.frequency)}
      </div>
      ${textArea('description', 'Instruções de personalidade', p.description, 'maxlength="1500" placeholder="Ex.: inclua exemplos quando explicar código."')}
      ${textArea('projectContext', 'Contexto de projeto', settings.projectContext, 'maxlength="5000" placeholder="Descreva um projeto ativo, tecnologias ou preferências."')}
      <div class="form-actions">${saveButton('Salvar personalidade')}</div>
    </form>`);
  const form = pane.querySelector('[data-personality-form]');
  bindRanges(form);
  form.addEventListener('submit', run(context, async () => {
    const frequency = formValue(form, 'frequency');
    const mascot = { ...settings.mascot, frequency };
    await context.updateSettings({
      userName: formValue(form, 'userName').trim(), projectContext: formValue(form, 'projectContext').trim(), mascot,
      personality: {
        profile: formValue(form, 'profile'), responseLength: formValue(form, 'responseLength'), frequency,
        humor: Number(formValue(form, 'humor')), formality: Number(formValue(form, 'formality')),
        spontaneity: Number(formValue(form, 'spontaneity')), description: formValue(form, 'description').trim(),
      },
    });
    if (context.native) void context.api.invoke('overlay:visual', { appearance: mascot }).catch(() => {});
    context.notify('Personalidade salva.');
  }));
}

function privacyPanel(pane, context) {
  pane.innerHTML = card('Privacidade', 'Controle dados e permissões neste dispositivo.', `
    <form class="stack" data-privacy-form>
      ${makeToggle('rememberHistory', 'Armazenar histórico', context.settings.rememberHistory, 'Mantém as conversas entre sessões neste computador.')}
      ${makeToggle('voiceEnabled', 'Permitir microfone', context.settings.voiceEnabled)}
      <div class="form-actions">${saveButton('Salvar privacidade')}</div>
    </form>
    <div class="credentials-form stack">
      <button type="button" class="button ghost" data-chat-link>${icon('history', 17)} Gerenciar histórico de conversas</button>
      <button type="button" class="button ghost" data-screen-link>${icon('eye', 17)} Permissões de captura de tela</button>
    </div>`);
  pane.querySelector('[data-privacy-form]').addEventListener('submit', run(context, async (form) => {
    const voiceEnabled = form.elements.voiceEnabled.checked;
    if (!voiceEnabled) await context.voice.unlisten();
    await context.updateSettings({ rememberHistory: form.elements.rememberHistory.checked, voiceEnabled });
    context.notify('Preferências de privacidade salvas.');
  }));
  pane.querySelector('[data-chat-link]').addEventListener('click', () => context.go('chat'));
  pane.querySelector('[data-screen-link]').addEventListener('click', () => context.go('vision'));
}

function displayPanel(pane, context) {
  pane.innerHTML = card('Modos de exibição', 'Alterne entre a janela completa, formatos compactos e modos da bandeja.', `
    <form class="stack" data-display-form>
      ${select('mode', 'Modo', context.modes, context.settings.mode || 'full')}
      <div class="form-actions">${saveButton('Alternar modo')}</div>
    </form>`);
  pane.querySelector('[data-display-form]').addEventListener('submit', run(context, async (form) => {
    await context.changeMode(formValue(form, 'mode'));
  }));
}

function mountSettings(root, context, initialTab) {
  let live = true;
  let version = 0;
  let disposeVoice;
  root.innerHTML = `<div class="workspace preferences-workspace">
    ${page('Configurações', 'Gerencie a conta de IA, voz, privacidade e exibição.')}
    <div class="settings-grid">
      <nav class="card preferences-menu" data-settings-menu aria-label="Opções de configuração">
        ${tabs.map(([id, label, glyph]) => `<button type="button" class="nav-link" data-settings-tab="${id}">${icon(glyph, 18)}<span>${label}</span>${icon('chevron', 14)}</button>`).join('')}
      </nav>
      <div class="settings-pane" data-settings-pane></div>
    </div>
  </div>`;
  const pane = root.querySelector('[data-settings-pane]');
  function show(tab) {
    disposeVoice?.();
    disposeVoice = undefined;
    currentTab = tab;
    const stamp = ++version;
    const current = () => live && version === stamp;
    root.querySelectorAll('[data-settings-tab]').forEach((item) => item.setAttribute('aria-current', item.dataset.settingsTab === tab ? 'page' : 'false'));
    pane.replaceChildren();
    if (tab === 'start') startupPanel(pane, context, show);
    if (tab === 'ai') void aiPanel(pane, context, current);
    if (tab === 'voice') void voicePanel(pane, context, current).then((dispose) => {
      if (current()) disposeVoice = dispose;
      else dispose?.();
    }).catch((error) => { if (current()) context.notify(error.message, true); });
    if (tab === 'personality') personalityPanel(pane, context);
    if (tab === 'privacy') privacyPanel(pane, context);
    if (tab === 'display') displayPanel(pane, context);
  }
  root.querySelector('[data-settings-menu]').addEventListener('click', (event) => {
    const button = event.target.closest('[data-settings-tab]');
    if (button) show(button.dataset.settingsTab);
  });
  show(initialTab ?? currentTab ?? (context.settings.setupComplete ? 'ai' : 'start'));
  return () => {
    live = false;
    disposeVoice?.();
  };
}

export function mountPreferences(root, route, context, settingsTab) {
  if (route === 'theme') return mountTheme(root, context);
  if (route === 'mascot') return mountMascotEditor(root, context);
  return mountSettings(root, context, settingsTab);
}
