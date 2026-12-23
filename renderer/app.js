import './style.css';
import { mountStudio, studioCommand, initStudio } from './studio.js';
import { api } from './bridge.js';
import { mountMascot } from './mascot.js';
import { mountPanel } from './panels.js';
import { createVoice } from './voice.js';
import { mountCoach } from './ui-coach.js';
import { mountControl } from './ui-control.js';
import { mountPreferences } from './ui-settings.js';
import { applyTheme, normalizeSettings } from './ui-preferences.js';
import { displayDate, displayTime, escapeHtml, formatBytes, icon, makeOptions } from './ui-utils.js';

const app = document.querySelector('#app');
const native = api.isDesktop === true || Boolean(window.astras);
const compactModes = new Set(['mini', 'floating', 'sidebar', 'compact']);
const modes = [
  ['full', 'Aplicativo completo'], ['mini', 'Miniassistente'], ['floating', 'Barra flutuante'],
  ['sidebar', 'Barra lateral'], ['compact', 'Barra compacta'], ['tray', 'Bandeja'], ['mascot', 'Só mascote'],
  ['invisible', 'Invisível'], ['voice', 'Só voz'], ['gamer', 'Modo gamer'],
];
const commandExamples = [
  ['Python para Windows', ['Baixe o Python no meu PC', 'Instale o Python']],
  ['Abrir aplicativos e pastas', ['Abra a calculadora', 'Abra meu atalho Discord', 'Abra Documentos']],
  ['Ajustar o áudio', ['Volume 35', 'Aumente o volume', 'Silencie o volume', 'Qual é o volume?']],
  ['Organizar a área de trabalho', ['Minimize a janela do Bloco de Notas', 'Foque a janela do Spotify', 'Organize as janelas em cascata', 'Mostre a área de trabalho']],
];

const routeGroups = [
  ['Assistente', [
    ['home', 'Visão geral', 'grid'], ['chat', 'Conversas', 'chat'], ['studio', 'Creative Studio', 'spark'], ['coach', 'Coach de tela', 'eye'], ['automations', 'Automações', 'bolt'],
    ['activity', 'Atividades', 'activity'], ['projects', 'Projetos', 'code'],
  ]],
  ['Computador', [
    ['games', 'Central gamer', 'game'], ['system', 'Sistema', 'cpu'], ['desktop', 'Área de trabalho', 'monitor'],
    ['programs', 'Programas', 'grid'], ['filespace', 'Arquivos e pastas', 'folder'], ['vision', 'Visão computacional', 'eye'],
  ]],
  ['Personalização', [
    ['mascot', 'Mascote', 'robot'], ['theme', 'Aparência', 'palette'], ['extensions', 'Extensões', 'plug'],
    ['settings', 'Configurações', 'settings'], ['permissions', 'Permissões', 'shield'],
  ]],
];

const routes = Object.fromEntries(routeGroups.flatMap(([, entries]) => entries.map(([id, label, symbol]) => [id, { label, symbol }])));
let settings = normalizeSettings();
let route = '';
let cleanup = () => {};
let telemetry;
let providers = [];
let history = [];
let busy = false;
let awaitingAI = false;
let voiceState = 'idle';
let quickAudio;
let setMascotState;
let setMascotMode;
let mode = 'full';
let scopeTimer;
let emergency = false;
let nativeEmergency = false;
let continuousRequested = false;
let resumeAfterSpeech = false;
let mascotCapture = null;
let recognitionTest = null;
let requestGeneration = 0;

const voice = createVoice({
  async onTranscript(text) {
    if (typeof text !== 'string' || !text.trim() || emergency) return;
    if (recognitionTest) {
      await stopRecognitionTest('transcript', text.trim());
      return;
    }
    const fromMascot = Boolean(mascotCapture);
    mascotCapture = null;
    const generation = requestGeneration;
    if (native) {
      try {
        if (await api.invoke('routine:voice', { value: text })) {
          if (currentRequest(generation)) {
            const reply = 'Rotina acionada por voz.';
            notify(reply);
            if (fromMascot) {
              updateVoiceMessage(reply);
              await speakResponse(reply);
              if (!resumeAfterSpeech) resumeContinuousVoice();
            }
          }
          return;
        }
      } catch (error) {
        notify(error.message, true);
        if (fromMascot) updateVoiceMessage(error.message);
        return;
      }
    }
    if (busy || !currentRequest(generation)) return;
    const submitToAI = fromMascot || mode === 'voice' || continuousRequested;
    const quiet = fromMascot || mode === 'voice';
    if (native || submitToAI) {
      const accepted = await ask(text, [], { submitToAI, quiet });
      if (accepted || submitToAI || !currentRequest(generation)) return;
    }
    if (!app.querySelector('[data-compose]')) go('chat');
    const input = app.querySelector('[data-compose]');
    if (input) {
      input.value = text;
      input.focus();
      resizeCompose(input);
    }
  },
  onState(state) {
    const finishedSpeech = voiceState === 'speaking' && state === 'idle';
    const finishedListening = voiceState === 'listening' && state === 'idle';
    voiceState = state;
    broadcastState(busy ? 'thinking' : state);
    if (recognitionTest && !recognitionTest.ending) {
      if (state === 'listening') {
        recognitionTest.started = true;
        recognitionTest.report({ type: 'listening' });
      } else if (finishedListening && recognitionTest.started) {
        void stopRecognitionTest('error', 'Nenhuma frase foi reconhecida. Tente novamente.');
      }
    }
    if (mascotCapture && state === 'listening') mascotCapture.started = true;
    if (mascotCapture?.started && finishedListening) {
      mascotCapture = null;
      resumeContinuousVoice();
    }
    if (finishedSpeech && resumeAfterSpeech) {
      resumeAfterSpeech = false;
      resumeContinuousVoice();
    }
  },
  onError(message) {
    if (recognitionTest) {
      void stopRecognitionTest('error', message);
      return;
    }
    notify(message, true);
    if (mascotCapture) updateVoiceMessage(message);
  },
});

const context = {
  api, native, voice, notify, go, icon, modes, changeMode,
  testRecognition, stopRecognitionTest,
  get settings() { return settings; },
  get providers() { return providers; },
  updateSettings, loadProviders,
  setMascotStateHandler(callback) { setMascotState = callback; },
};

function playFeedback() {
  if (!settings.theme.sounds) return;
  try {
    quickAudio ??= new AudioContext();
    const node = quickAudio.createOscillator();
    const gain = quickAudio.createGain();
    node.type = 'sine';
    node.frequency.setValueAtTime(460, quickAudio.currentTime);
    node.frequency.exponentialRampToValueAtTime(720, quickAudio.currentTime + 0.09);
    gain.gain.setValueAtTime(0.07, quickAudio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, quickAudio.currentTime + 0.12);
    node.connect(gain).connect(quickAudio.destination);
    node.start();
    node.stop(quickAudio.currentTime + 0.13);
  } catch {
    // Audio feedback is optional and must not affect clicks.
  }
}

function notify(message, danger = false) {
  const box = app.querySelector('[data-toast]');
  if (!box) return;
  clearTimeout(scopeTimer);
  box.innerHTML = `${icon(danger ? 'help' : 'check', 18)} <span>${escapeHtml(message || 'A operação não pôde ser concluída.')}</span>`;
  box.dataset.danger = String(danger);
  box.hidden = false;
  scopeTimer = setTimeout(() => { box.hidden = true; }, 5600);
}

async function updateSettings(patch) {
  const result = await api.invoke('settings:set', patch);
  settings = normalizeSettings({ ...settings, ...patch, ...(result || {}) });
  applyTheme(settings.theme);
  return settings;
}

async function loadProviders() {
  try {
    const result = await api.invoke('ai:providers');
    providers = Array.isArray(result) ? result : result?.providers ?? [];
  } catch {
    providers = [];
  }
  paintProvider();
  return providers;
}

function paintProvider() {
  const tag = app.querySelector('[data-provider]');
  const selected = providers.find((item) => item.id === settings.provider);
  if (!tag) return;
  tag.innerHTML = selected?.configured
    ? `${icon('plug', 15)}<span>${escapeHtml(selected.name)}</span>`
    : `${icon('plug', 15)}<span>Configurar IA</span>`;
  tag.title = selected?.configured ? 'Preferências de IA' : 'Configurar provedor de inteligência artificial';
}

function broadcastState(state) {
  setMascotState?.(state);
  const label = { idle: 'Em espera', listening: 'Escutando', speaking: 'Falando', thinking: 'Processando' }[state] ?? state;
  app.querySelectorAll('[data-voice-state]').forEach((item) => { item.textContent = label; });
  app.querySelectorAll('[data-microphone]').forEach((button) => {
    button.setAttribute('aria-pressed', String(voiceState === 'listening'));
    const title = voiceState === 'listening' ? 'Parar escuta' : 'Falar com o A.S.T.R.A.S.';
    button.title = title;
    button.setAttribute('aria-label', title);
  });
  if (native) void api.invoke('overlay:visual', { state }).catch(() => {});
}

async function toggleMicrophone() {
  if (recognitionTest) {
    await stopRecognitionTest();
    return;
  }
  if (!settings.voiceEnabled) {
    go('settings', { settingsTab: 'voice', refresh: true });
    notify('Ative o microfone em Configurações → Voz.', true);
    return;
  }
  if (voiceState === 'listening' || continuousRequested || mascotCapture) {
    mascotCapture = null;
    continuousRequested = false;
    resumeAfterSpeech = false;
    await voice.unlisten();
    return;
  }
  if (voiceState === 'speaking') await voice.stop();
  try {
    continuousRequested = settings.voice.continuous;
    const started = await voice.listen({
      ...settings.voice,
      requireWakeWord: settings.voice.continuous ? settings.voice.requireWakeWord : false,
    });
    if (!started) continuousRequested = false;
  } catch (error) {
    continuousRequested = false;
    notify(error.message, true);
  }
}

async function testRecognition(config, report) {
  if (!settings.voiceEnabled) throw new Error('Ative e salve a permissão de escuta em Voz e microfone.');
  if (busy || emergency || nativeEmergency) throw new Error('O microfone está indisponível neste momento.');
  if (recognitionTest) await stopRecognitionTest();
  continuousRequested = false;
  resumeAfterSpeech = false;
  mascotCapture = null;
  const test = { report, started: false, ending: false };
  recognitionTest = test;
  test.timer = setTimeout(() => {
    if (recognitionTest === test) void stopRecognitionTest('error', 'O teste terminou sem reconhecer uma frase.');
  }, 18000);
  try {
    const started = await voice.listen({
      ...config, locale: 'pt-BR', continuous: false, requireWakeWord: false, waitForStart: true,
    });
    if (!started && recognitionTest === test && !test.ending) {
      await stopRecognitionTest('error', 'O reconhecimento de fala não iniciou.');
    }
  } catch (error) {
    if (recognitionTest === test) await stopRecognitionTest('error', error.message);
  }
}

function stopRecognitionTest(type = 'stopped', text = '') {
  const test = recognitionTest;
  if (!test || test.ending) return test?.closing ?? Promise.resolve();
  test.ending = true;
  clearTimeout(test.timer);
  test.report({ type, text });
  test.closing = voice.unlisten().catch(() => {}).finally(() => {
    if (recognitionTest === test) recognitionTest = null;
  });
  return test.closing;
}

async function listenFromMascot({ configured } = {}) {
  if (recognitionTest) await stopRecognitionTest();
  if (configured === false || !settings.voiceEnabled) {
    go('settings', { settingsTab: 'voice', refresh: true });
    notify('Ative o microfone em Voz para conversar com o mascote.', true);
    await updateVoiceMessage('Ative o microfone em Configurações → Voz.');
    return;
  }
  if (mascotCapture) {
    mascotCapture = null;
    await voice.unlisten();
    resumeContinuousVoice();
    return;
  }
  if (busy || emergency) {
    await updateVoiceMessage('Aguarde a resposta em andamento.');
    return;
  }
  resumeAfterSpeech = false;
  const capture = { started: false };
  mascotCapture = capture;
  const started = await voice.listen({
    ...settings.voice,
    continuous: false,
    requireWakeWord: false,
    waitForStart: true,
  });
  if (!started && mascotCapture === capture) {
    mascotCapture = null;
    resumeContinuousVoice();
  }
}

function updateVoiceMessage(message) {
  if (!native || typeof message !== 'string') return Promise.resolve();
  return api.invoke('overlay:visual', { message }).catch(() => {});
}

function currentRequest(generation) {
  return generation === requestGeneration && !emergency;
}

async function speakResponse(reply) {
  resumeAfterSpeech = continuousRequested;
  if (!(await voice.speak(reply, settings.voice))) resumeAfterSpeech = false;
}

function resumeContinuousVoice() {
  if (!continuousRequested || !settings.voiceEnabled || emergency || mascotCapture || recognitionTest || voiceState !== 'idle') return;
  void voice.listen({ ...settings.voice, continuous: true }).then((started) => {
    if (!started) continuousRequested = false;
  }).catch((error) => {
    continuousRequested = false;
    notify(error.message, true);
  });
}

async function changeMode(next, silent = false) {
  try {
    if (!modes.some(([id]) => id === next)) return;
    if (native && !silent) await api.invoke('desktop:mode', { mode: next });
    if (!native && !['full', ...compactModes, 'gamer'].includes(next)) {
      notify('Este modo usa a bandeja e as janelas do aplicativo Windows.', true);
      return;
    }
    mode = next;
    app.dataset.mode = next;
    app.querySelector('[data-mode-select]').value = next;
    setMascotMode?.(next);
    if (compactModes.has(next) && route !== 'chat' && route !== 'home') go('chat');
    if (mode === 'voice' && settings.voiceEnabled && voiceState === 'idle' && !continuousRequested) {
      continuousRequested = true;
      resumeContinuousVoice();
    }
  } catch (error) {
    notify(error.message, true);
  }
}

function shell() {
  app.innerHTML = `
    <a class="skip-link" href="#main">Pular para o conteúdo</a>
    <aside class="sidebar" aria-label="Menu principal">
      <button class="brand" type="button" data-route="home">
        <span class="brand-icon">${icon('logo', 25)}</span><span>A.S.T.R.A.S.</span>
      </button>
      <nav class="side-nav">
        ${routeGroups.map(([label, entries]) => `
          <div class="nav-group">
            <p>${label}</p>
            ${entries.map(([id, title, glyph]) => `<button type="button" class="nav-link" data-route="${id}">${icon(glyph, 18)}<span>${title}</span>${icon('chevron', 13)}</button>`).join('')}
          </div>`).join('')}
      </nav>
      <div class="sidebar-footer">
        <button type="button" class="emergency" data-emergency title="Interromper atividades (Ctrl + Shift + F12)">${icon('stop', 16)}<span>Interromper atividades</span></button>
        <span class="environment-label"><i></i>${native ? 'Aplicativo desktop' : 'Prévia do aplicativo'}</span>
      </div>
    </aside>
    <header class="topbar">
      <div class="topbar-title">
        <button class="icon-button mobile-menu" type="button" aria-label="Abrir menu" aria-expanded="false" data-menu>${icon('menu', 21)}</button>
        <span data-breadcrumb></span>
      </div>
      <div class="topbar-actions">
        <button type="button" class="provider-pill" data-provider data-route="settings" data-open-settings="ai">${icon('plug', 15)}<span>Configurar IA</span></button>
        <div class="mode-wrap">${icon('monitor', 17)}<select class="mode-select" data-mode-select aria-label="Modo de exibição">${makeOptions(modes, 'full')}</select>${icon('down', 12)}</div>
        <span class="compact-metrics" data-compact-metrics aria-label="Processador e memória"></span>
        <span class="topbar-divider"></span>
        <time data-clock class="topbar-clock" aria-label="Hora local">${displayTime()}</time>
        <button class="icon-button topbar-settings" data-route="settings" type="button" aria-label="Configurações">${icon('settings', 19)}</button>
      </div>
    </header>
    <main id="main" class="main" tabindex="-1"></main>
    <dialog class="command-guide card" data-command-guide aria-labelledby="command-guide-title">
      <header class="command-guide-header">
        <div><h2 id="command-guide-title">Comandos do computador</h2><p>Disponíveis no aplicativo Windows, por voz e por texto, sem conectar uma IA.</p></div>
        <form method="dialog"><button type="submit" class="icon-button" title="Fechar" aria-label="Fechar">${icon('close', 20)}</button></form>
      </header>
      <div class="command-guide-list">
        ${commandExamples.map(([title, examples]) => `<section><h3>${title}</h3><ul>${examples.map((example) => `<li>${escapeHtml(example)}</li>`).join('')}</ul></section>`).join('')}
      </div>
      <p class="command-guide-note">No mascote, abra Opções → Conversar. No aplicativo, use Ctrl + Shift + Espaço ou o botão do microfone.</p>
    </dialog>
    <div class="toast" role="status" data-toast hidden></div>`;
  app.querySelector('[data-menu]').addEventListener('click', (event) => {
    const open = app.classList.toggle('menu-open');
    event.currentTarget.setAttribute('aria-expanded', String(open));
  });
  app.querySelector('[data-mode-select]').addEventListener('change', (event) => {
    const next = event.target.value;
    event.target.value = mode;
    void changeMode(next);
  });
  app.addEventListener('click', (event) => {
    const target = event.target.closest('[data-route]');
    if (target) {
      playFeedback();
      const settingsTab = target.dataset.openSettings;
      go(target.dataset.route, settingsTab ? { settingsTab, refresh: true } : {});
    }
    if (event.target.closest('[data-command-help]')) app.querySelector('[data-command-guide]').showModal();
    if (event.target.closest('[data-emergency]')) void stopEverything();
  });
  document.addEventListener('keydown', (event) => {
    if (!native && event.ctrlKey && event.shiftKey && event.code === 'Space') {
      event.preventDefault();
      void toggleMicrophone();
    }
    if (event.key === 'Escape' && app.classList.contains('menu-open')) {
      app.classList.remove('menu-open');
      app.querySelector('[data-menu]').setAttribute('aria-expanded', 'false');
    }
  });
  api.on?.('desktop:mode-changed', (next) => void changeMode(next, true));
  api.on?.('desktop:navigate', (next) => { if (next === 'coach') go('coach'); });
  api.on?.('desktop:voice-toggle', () => void toggleMicrophone());
  api.on?.('desktop:mascot-listen', (payload) => {
    void listenFromMascot(payload).catch((error) => {
      mascotCapture = null;
      notify(error.message, true);
      void updateVoiceMessage(error.message);
    });
  });
  api.on?.('desktop:mascot-stop', () => {
    mascotCapture = null;
    continuousRequested = false;
    resumeAfterSpeech = false;
    if (recognitionTest) void stopRecognitionTest();
    else void voice.stop();
  });
  api.on?.('permissions:update', (permissions) => {
    const stopped = permissions?.emergency === true;
    if (stopped && !nativeEmergency && !emergency) {
      void stopRendererWork();
      notify('Ações interrompidas. Para reativar, abra Permissões.');
    }
    nativeEmergency = stopped;
  });
  setInterval(() => {
    const label = app.querySelector('[data-clock]');
    if (label) label.textContent = displayTime();
  }, 15000);
  if (native) {
    const updateCompact = async () => {
      if (!compactModes.has(mode) || route === 'home') return;
      try { updateCompactMetrics(await api.invoke('system:telemetry')); }
      catch { updateCompactMetrics(); }
    };
    setInterval(updateCompact, 10000);
  }
}

function stopRendererWork() {
  requestGeneration += 1;
  mascotCapture = null;
  continuousRequested = false;
  resumeAfterSpeech = false;
  return Promise.allSettled([recognitionTest ? stopRecognitionTest() : voice.stop(), api.invoke('ai:cancel')]);
}

async function stopEverything() {
  if (emergency) return;
  emergency = true;
  try {
    await Promise.all([stopRendererWork(), native ? api.invoke('desktop:emergency') : Promise.resolve()]);
    notify('Atividades interrompidas.');
  } catch (error) {
    notify(error.message, true);
  } finally {
    emergency = false;
  }
}

function go(next, options = {}) {
  if (!routes[next]) next = 'home';
  if (route === next && !options.refresh) return;
  cleanup();
  cleanup = () => {};
  setMascotState = undefined;
  setMascotMode = undefined;
  route = next;
  const main = app.querySelector('#main');
  main.replaceChildren();
  main.dataset.routeView = next;
  main.scrollTop = 0;
  app.classList.remove('menu-open');
  app.querySelector('[data-menu]').setAttribute('aria-expanded', 'false');
  app.querySelector('[data-breadcrumb]').innerHTML = `${icon(routes[next].symbol, 17)} <span>${routes[next].label}</span>`;
  for (const item of app.querySelectorAll('.nav-link')) {
    item.setAttribute('aria-current', item.dataset.route === next ? 'page' : 'false');
  }
  if (next === 'home') cleanup = dashboard(main);
  else if (next === 'chat') cleanup = conversations(main);
  else if (next === 'studio') cleanup = mountStudio(main, context);
  else if (next === 'coach') cleanup = mountCoach(main, context);
  else if (next === 'permissions' || next === 'programs') cleanup = mountControl(main, next, context);
  else if (['mascot', 'theme', 'settings'].includes(next)) cleanup = mountPreferences(main, next, context, options.settingsTab);
  else cleanup = mountPanel(main, next) || (() => {});
  paintProvider();
  broadcastState(busy ? 'thinking' : voiceState);
}

function telemetryMarkup(data) {
  const values = [
    ['cpu', 'Processador', data?.cpu?.usage, data?.cpu?.name, 'primary'],
    ['memory', 'Memória RAM', data?.memory?.usage, data?.memory?.total ? `${formatBytes(data.memory.used)} de ${formatBytes(data.memory.total)}` : '', 'secondary'],
    ['drive', 'Placa de vídeo', data?.gpu?.[0]?.usage, data?.gpu?.[0]?.name, 'teal'],
  ];
  return values.map(([glyph, label, reading, detail, color]) => {
    const parsed = reading == null ? NaN : Number(reading);
    const available = Number.isFinite(parsed);
    const percentage = available ? Math.max(0, Math.min(100, parsed)) : 0;
    return `<div class="metric" title="${escapeHtml(detail || label)}">
      <div class="metric-line"><span>${icon(glyph, 15)} ${label}</span><strong>${available ? `${Math.round(percentage)}%` : '—'}</strong></div>
      <div class="metric-track" data-color="${color}"${available ? ` role="meter" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(percentage)}"` : ' aria-hidden="true"'}><i style="width:${percentage}%"></i></div>
      ${detail ? `<small>${escapeHtml(detail)}</small>` : ''}
    </div>`;
  }).join('');
}

function updateCompactMetrics(data) {
  const child = app.querySelector('[data-compact-metrics]');
  if (!child) return;
  const hints = [
    ['CPU', data?.cpu?.usage],
    ['RAM', data?.memory?.usage],
  ];
  child.textContent = hints
    .filter(([, usage]) => typeof usage === 'number' && Number.isFinite(usage))
    .map(([name, usage]) => `${name} ${Math.round(usage)}%`)
    .join(' · ');
}

function dashboard(main) {
  const greeting = settings.userName ? `Olá, ${escapeHtml(settings.userName)}` : 'Central de comando';
  main.innerHTML = `<div class="workspace dashboard">
    <header class="page-heading home-heading">
      <div><p class="date-label">${displayDate()}</p><h1>${greeting}</h1></div>
      ${settings.setupComplete ? '' : `<button type="button" class="button setup-link" data-route="settings" data-open-settings="start">${icon('settings', 16)} Configuração inicial ${icon('arrow', 16)}</button>`}
    </header>
    <div class="dashboard-grid">
      <section class="assistant-space" aria-labelledby="assistant-heading">
        <div class="hero">
          <div class="hero-grid" aria-hidden="true"></div>
          <div class="hero-halo" aria-hidden="true"></div>
          <div class="hero-model" data-home-mascot></div>
          <div class="hero-copy">
            <div class="hero-identity"><span>${icon('spark', 16)}</span>A.S.T.R.A.S.</div>
            <h2 id="assistant-heading">Em que posso<br>ajudar?</h2>
            <p>Converse, automatize tarefas e controle seu computador em um só lugar.</p>
            <button class="button hero-action" type="button" data-route="chat">Abrir conversas ${icon('arrow', 16)}</button>
          </div>
          <div class="hero-status"><i class="status-dot"></i><span data-voice-state>Em espera</span></div>
          <button type="button" class="icon-button hero-model-button" data-route="mascot" aria-label="Personalizar mascote" title="Personalizar mascote">${icon('sliders', 17)}</button>
        </div>
        ${composerMarkup(false)}
      </section>
      <aside class="overview-stack">
        <section class="card telemetry-card" aria-labelledby="telemetry-title">
          <header class="card-header"><div class="card-heading"><span class="section-icon">${icon('activity', 18)}</span><h2 id="telemetry-title">Visão do sistema</h2></div><button class="icon-button small" type="button" data-route="system" aria-label="Abrir sistema" title="Abrir sistema">${icon('external', 16)}</button></header>
          <div class="metrics" data-metrics>${telemetryMarkup(telemetry)}</div>
          <div class="telemetry-note" data-telemetry-note>${telemetry ? 'Leitura em tempo real' : 'Aguardando leitura'}</div>
        </section>
        <section class="card shortcuts-card" aria-labelledby="shortcuts-title">
          <header class="card-header"><div class="card-heading"><span class="section-icon">${icon('bolt', 17)}</span><h2 id="shortcuts-title">Ações rápidas</h2></div></header>
          <div class="quick-actions">${[
            ['games', 'game', 'Abrir jogos', 'Central gamer'],
            ['automations', 'bolt', 'Criar rotina', 'Automações'],
            ['vision', 'eye', 'Analisar tela', 'Visão computacional'],
            ['projects', 'code', 'Trabalhar em projeto', 'Projetos'],
          ].map(([id, glyph, title, detail]) => `<button type="button" class="quick-action" data-route="${id}"><span class="quick-icon" data-glyph="${glyph}">${icon(glyph, 19)}</span><span><strong>${title}</strong><small>${detail}</small></span>${icon('chevron', 15)}</button>`).join('')}</div>
        </section>
      </aside>
    </div>
  </div>`;
  const host = main.querySelector('[data-home-mascot]');
  const mascot = mountMascot(host, { ...settings.mascot, personality: settings.personality, orbit: false });
  setMascotState = (state) => mascot.setState(state);
  setMascotMode = (currentMode) => {
    mascot.setSuspended?.(compactModes.has(currentMode) || ['tray', 'mascot', 'invisible', 'voice', 'gamer'].includes(currentMode));
  };
  setMascotMode(mode);
  wireComposer(main);
  let live = true;
  async function readTelemetry() {
    try {
      const reading = await api.invoke('system:telemetry');
      if (!reading) throw new Error('Aguardando telemetria');
      telemetry = reading;
      if (!live) return;
      updateCompactMetrics(reading);
      main.querySelector('[data-metrics]').innerHTML = telemetryMarkup(dataWithAvailableGpu(reading));
      main.querySelector('[data-telemetry-note]').textContent = 'Leitura em tempo real';
    } catch {
      if (!live) return;
      main.querySelector('[data-telemetry-note]').textContent = native
        ? 'Leitura indisponível neste momento'
        : 'Abra no Windows para ver seus dados';
    }
  }
  void readTelemetry();
  const interval = setInterval(readTelemetry, 10000);
  return () => {
    live = false;
    clearInterval(interval);
    mascot.dispose();
  };
}

function dataWithAvailableGpu(data) {
  return Array.isArray(data.gpu) ? data : { ...data, gpu: [] };
}

function composerMarkup(inChat) {
  return `<form class="composer${inChat ? ' composer-chat' : ''}" data-composer>
    <div class="composer-input"><label class="sr-only" for="compose">Mensagem para o A.S.T.R.A.S.</label>
      <textarea id="compose" rows="1" required maxlength="24000" data-compose placeholder="Peça algo ao A.S.T.R.A.S."></textarea>
    </div>
    <div class="attachment-row" data-attachments hidden></div>
    <div class="composer-tools">
      <div class="compose-left">
        <input type="file" data-file class="sr-only" tabindex="-1" accept=".md,.txt,.csv,.json,.xml,.html,.js,.ts,.py,.log,.yaml,.yml,.png,.jpg,.jpeg,.webp" multiple>
        <button type="button" class="icon-button" data-attach aria-label="Anexar arquivo" title="Anexar arquivo">${icon('paperclip', 19)}</button>
        <button type="button" class="icon-button" data-microphone aria-label="Falar com o A.S.T.R.A.S." aria-pressed="false" title="Falar com o A.S.T.R.A.S.">${icon('mic', 19)}</button>
        <button type="button" class="icon-button" data-command-help aria-label="Comandos do computador" title="Comandos do computador">${icon('help', 19)}</button>
        <span class="compose-divider"></span>
        <button type="button" class="pill plan-control" data-plan aria-pressed="false" title="Planejar uma tarefa com o agente">${icon('bolt', 15)} <span>Planejar tarefa</span></button>
      </div>
      <button type="button" class="icon-button cancel-answer" data-cancel-answer aria-label="Cancelar resposta" title="Cancelar resposta"${awaitingAI ? '' : ' hidden'}>${icon('stop', 18)}</button>
      <button type="submit" class="send-button" aria-label="Enviar" title="Enviar" ${busy ? 'disabled' : ''}>${icon('up', 21)}</button>
    </div>
  </form>`;
}

function resizeCompose(input) {
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 140)}px`;
}

async function fileToAttachment(file) {
  if (/^image\/(png|jpeg|webp)$/.test(file.type)) {
    if (file.size > 2 * 1024 * 1024) throw new Error(`A imagem ${file.name} excede 2 MB.`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    let raw = '';
    for (let offset = 0; offset < bytes.length; offset += 8192) {
      raw += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    }
    return { name: file.name, mime: file.type, data: btoa(raw) };
  }
  if (!/\.(md|txt|csv|json|xml|html|js|ts|py|log|ya?ml)$/i.test(file.name)) {
    throw new Error('Use um arquivo de texto, de código ou uma imagem PNG, JPG ou WebP.');
  }
  if (file.size > 64 * 1024) throw new Error(`O texto ${file.name} excede 64 KB.`);
  return { name: file.name, mime: 'text/plain', text: await file.text() };
}

function wireComposer(root) {
  const form = root.querySelector('[data-composer]');
  const input = form.querySelector('[data-compose]');
  const fileInput = form.querySelector('[data-file]');
  const attachmentsHost = form.querySelector('[data-attachments]');
  const plan = form.querySelector('[data-plan]');
  let attachments = [];
  let wantsPlan = false;
  function showAttachments() {
    attachmentsHost.hidden = !attachments.length;
    attachmentsHost.innerHTML = attachments.map((item, index) => `<span class="attachment-chip">${icon('file', 14)} <span>${escapeHtml(item.name)}</span><button type="button" class="icon-button small" data-remove-attachment="${index}" aria-label="Remover ${escapeHtml(item.name)}">${icon('close', 13)}</button></span>`).join('');
  }
  attachmentsHost.addEventListener('click', (event) => {
    const button = event.target.closest('[data-remove-attachment]');
    if (!button) return;
    attachments.splice(Number(button.dataset.removeAttachment), 1);
    showAttachments();
  });
  form.querySelector('[data-attach]').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    for (const file of [...fileInput.files].slice(0, 3 - attachments.length)) {
      try { attachments.push(await fileToAttachment(file)); } catch (error) { notify(error.message, true); }
    }
    fileInput.value = '';
    showAttachments();
  });
  form.querySelector('[data-microphone]').addEventListener('click', () => void toggleMicrophone());
  form.querySelector('[data-cancel-answer]').addEventListener('click', () => void api.invoke('ai:cancel').catch((error) => notify(error.message, true)));
  plan.addEventListener('click', () => {
    wantsPlan = !wantsPlan;
    plan.setAttribute('aria-pressed', String(wantsPlan));
    input.placeholder = wantsPlan ? 'Descreva o objetivo da tarefa.' : 'Peça algo ao A.S.T.R.A.S.';
    input.focus();
  });
  input.addEventListener('input', () => resizeCompose(input));
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const message = input.value.trim();
    if (!message || busy) return;
    playFeedback();
    if (wantsPlan) {
      if (attachments.length) {
        notify('Remova os anexos para enviar um objetivo ao planejador.', true);
        return;
      }
      try {
        await api.invoke('tasks:create', { goal: message });
        go('activity');
      } catch (error) { notify(error.message, true); }
      return;
    }
    const draft = input.value;
    const pendingAttachments = [...attachments];
    if (!(await ask(message, pendingAttachments))) return;
    if (input.value === draft) {
      input.value = '';
      resizeCompose(input);
    }
    attachments = attachments.filter((item) => !pendingAttachments.includes(item));
    showAttachments();
  });
}

function messageMarkup(message) {
  const isUser = message.role === 'user';
  return `<article class="message ${isUser ? 'user-message' : 'assistant-message'}">
    <div class="message-marker">${isUser ? escapeHtml((settings.userName || 'V').trim().charAt(0).toLocaleUpperCase('pt-BR')) : icon('spark', 18)}</div>
    <div class="message-body">
      <header><strong>${isUser ? escapeHtml(settings.userName || 'Você') : 'A.S.T.R.A.S.'}</strong>${message.at && !Number.isNaN(Date.parse(message.at)) ? `<time>${displayTime(message.at)}</time>` : ''}</header>
      <div class="message-copy">${escapeHtml(message.content)}</div>
    </div>
    ${isUser ? '' : `<button type="button" class="icon-button small play-answer" data-play-answer aria-label="Ler resposta em voz alta" title="Ler resposta">${icon('volume', 17)}</button>`}
  </article>`;
}

function paintMessages() {
  app.querySelectorAll('.send-button').forEach((button) => { button.disabled = busy; });
  app.querySelectorAll('[data-cancel-answer]').forEach((button) => { button.hidden = !awaitingAI; });
  const list = app.querySelector('[data-messages]');
  if (!list) return;
  list.innerHTML = history.length || busy ? `${history.map(messageMarkup).join('')}${busy ? `<div class="message pending-message"><div class="message-marker">${icon('spark', 18)}</div><span>${awaitingAI ? 'Gerando resposta' : 'Processando pedido'}<span class="pending-dots">…</span></span></div>` : ''}` : `
    <div class="chat-empty"><span class="chat-empty-icon">${icon('spark', 30)}</span><h2>Comece uma conversa</h2><p>Envie uma pergunta, dite uma mensagem ou anexe um arquivo.</p></div>`;
  list.scrollTop = list.scrollHeight;
}

function appendMessage(role, content) {
  history.push({ role, content, at: new Date().toISOString() });
}

async function ask(message, attachments, { submitToAI = true, quiet = false } = {}) {
  if (busy || emergency) return false;
  busy = true;
  const generation = requestGeneration;
  let submitted = false;
  paintMessages();
  broadcastState('thinking');
  try {
    if (voiceState === 'listening') await voice.unlisten();
    if (!currentRequest(generation)) return false;
    if (native && !attachments.length) {
      const command = studioCommand(message) || await api.invoke('desktop:command', { text: message });
      if (!currentRequest(generation)) return false;
      if (command?.handled) {
        const reply = command.text || (command.ok === false ? 'O comando não pôde ser concluído.' : 'Comando concluído.');
        submitted = true;
        appendMessage('user', message);
        appendMessage('assistant', reply);
        if (command.studio && !quiet) go('studio');
        else if (!quiet) go('chat');
        else await updateVoiceMessage(reply);
        if (currentRequest(generation) && (quiet || settings.voice.autoSpeak)) await speakResponse(reply);
        return true;
      }
    }
    if (!submitToAI) return false;
    const selected = providers.find((provider) => provider.id === settings.provider);
    if (!native && !selected?.configured) throw new Error('Abra o aplicativo Windows para configurar o provedor de IA.');
    if (selected && !selected.configured) throw new Error('Conecte um provedor em Configurações → Inteligência artificial.');
    submitted = true;
    awaitingAI = true;
    appendMessage('user', message);
    if (!quiet) go('chat');
    paintMessages();
    const result = await api.invoke('ai:send', { message, attachments });
    if (!currentRequest(generation)) return true;
    if (typeof result?.reply !== 'string' || !result.reply.trim()) throw new Error('O provedor não retornou uma resposta.');
    appendMessage('assistant', result.reply);
    if (quiet) await updateVoiceMessage(result.reply);
    if (currentRequest(generation) && (quiet || settings.voice.autoSpeak || mode === 'voice')) await speakResponse(result.reply);
    return true;
  } catch (error) {
    if (currentRequest(generation)) {
      notify(error.message, true);
      if (quiet) {
        await updateVoiceMessage(error.message);
        await speakResponse(error.message);
      }
    }
    return submitted;
  } finally {
    awaitingAI = false;
    busy = false;
    paintMessages();
    broadcastState(voiceState);
    if (!resumeAfterSpeech) resumeContinuousVoice();
  }
}

function conversations(main) {
  main.innerHTML = `<div class="workspace chat-workspace">
    <header class="page-heading"><div><h1>Conversas</h1><p>Comandos, perguntas e contexto com o seu assistente.</p></div>
      <button type="button" class="button ghost" data-clear-history>${icon('reset', 17)} Limpar conversa</button></header>
    <section class="card chat-card" aria-label="Conversa">
      <div class="messages" data-messages aria-live="polite"></div>
      ${composerMarkup(true)}
    </section>
  </div>`;
  paintMessages();
  wireComposer(main);
  main.querySelector('[data-messages]').addEventListener('click', (event) => {
    const button = event.target.closest('[data-play-answer]');
    if (!button) return;
    const text = button.closest('.message').querySelector('.message-copy').textContent;
    void voice.speak(text, settings.voice).catch((error) => notify(error.message, true));
  });
  main.querySelector('[data-clear-history]').addEventListener('click', async () => {
    if (busy) {
      notify('Interrompa a resposta em andamento para limpar a conversa.', true);
      return;
    }
    if (!window.confirm('Limpar todas as mensagens da conversa?')) return;
    try {
      await api.invoke('ai:clear');
      history = [];
      paintMessages();
      notify('Conversa limpa.');
    } catch (error) { notify(error.message, true); }
  });
  return () => {};
}

function start() {
  applyTheme(settings.theme);
  shell();
  initStudio(notify);
  go('home');
  void loadProviders();
  void api.invoke('settings:get').then((data) => {
    settings = normalizeSettings(data);
    applyTheme(settings.theme);
    go(route, { refresh: true });
    paintProvider();
  }).catch(() => {});
  void api.invoke('ai:history').then((data) => {
    if (!history.length && Array.isArray(data?.messages)) {
      history = data.messages;
      paintMessages();
    }
  }).catch(() => {});
}

start();
