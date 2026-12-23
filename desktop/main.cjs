const { app, BrowserWindow, Menu, Tray, Notification, dialog, desktopCapturer, globalShortcut, ipcMain,
  nativeImage, protocol, safeStorage, screen, session, shell } = require('electron');
const { execFile } = require('node:child_process');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { createSettings } = require('./settings.cjs');
const { createProjects } = require('./projects.cjs');
const { createSystem } = require('./system.cjs');
const { createTasks } = require('./tasks.cjs');
const { createAI } = require('./ai.cjs');
const { createVoice } = require('./voice.cjs');
const { createVoiceLibrary, voiceAgreement, spokenGreeting } = require('./voice-library.cjs');
const { createExtensions } = require('./extensions.cjs');
const { createPythonDownload } = require('./python-download.cjs');
const { createCommands } = require('./commands.cjs');
const { createPermissions } = require('./permissions.cjs');
const { createCoach } = require('./coach.cjs');
const { createCoachReminders, reminderText, localCoachIntent } = require('./coach-reminders.cjs');
const { randomUUID } = require('node:crypto');
const { createFilespace } = require('./filespace.cjs');
const { createInventory } = require('./inventory.cjs');
const { overlayBlock, clampPosition, centerIn, isInWorkArea } = require('./overlay-state.cjs');

const modes = {
  full: 'Aplicativo completo', mini: 'Miniassistente', floating: 'Barra flutuante',
  sidebar: 'Barra lateral', compact: 'Barra compacta', tray: 'Bandeja', mascot: 'Mascote independente',
  invisible: 'Invisível', voice: 'Por voz', gamer: 'Gamer',
};
const webApps = {
  whatsapp: 'https://web.whatsapp.com/', instagram: 'https://www.instagram.com/', tiktok: 'https://www.tiktok.com/',
  telegram: 'https://web.telegram.org/', discord: 'https://discord.com/app', spotify: 'https://open.spotify.com/',
  youtube: 'https://www.youtube.com/', gmail: 'https://mail.google.com/', outlook: 'https://outlook.live.com/mail/',
  github: 'https://github.com/',
};
const systemActions = new Set([
  'telemetry', 'games:list', 'games:add', 'games:remove', 'games:favorite', 'games:launch', 'games:cover',
  'apps:list', 'apps:open', 'power:list', 'power:set', 'power:restore', 'audio:get', 'audio:set', 'audio:key',
  'windows:arrange', 'desktop:wallpaper', 'desktop:wallpaperRestore', 'desktop:icons', 'diagnostics',
  'files:search', 'files:mkdir', 'files:write', 'files:rename', 'workstation:lock',
  'performance:history', 'diagnostics:network',
  'temp:list', 'temp:quarantine', 'temp:restore', 'temp:purge',
  'shortcuts:list', 'shortcuts:open', 'windows:list', 'windows:control',
  'programs:list', 'programs:close', 'programs:settings', 'programs:inspect',
]);
const filespaceActions = new Set(['filespace:list', 'filespace:search', 'filespace:open', 'filespace:plan',
  'filespace:commit', 'filespace:history', 'filespace:restore']);
const inventoryActions = new Set(['inventory:scan', 'inventory:pack', 'inventory:unpack']);
const coachActions = new Set(['coach:start', 'coach:analyze', 'coach:pause', 'coach:resume', 'coach:stop', 'coach:clear']);
const directCapabilities = {
  'apps:open': 'apps:open', 'games:launch': 'games:open', 'shortcuts:open': 'apps:open',
  'windows:arrange': 'windows:control', 'windows:control': 'windows:control', 'audio:set': 'audio:control',
  'audio:key': 'audio:control', 'power:set': 'power:change', 'power:restore': 'power:change',
  'programs:list': 'programs:read', 'programs:inspect': 'vision:structure',
  'programs:close': 'programs:control', 'programs:settings': 'programs:control',
};
const systemEffects = new Set([
  'apps:open', 'games:launch', 'games:add', 'games:remove', 'games:favorite', 'shortcuts:open',
  'windows:arrange', 'windows:control', 'audio:set', 'audio:key', 'power:set', 'power:restore',
  'desktop:wallpaper', 'desktop:wallpaperRestore', 'desktop:icons', 'workstation:lock',
  'files:mkdir', 'files:write', 'files:rename', 'temp:quarantine', 'temp:restore', 'temp:purge',
  'programs:close', 'programs:settings',
]);
const taskActions = new Set([
  'tasks:list', 'tasks:create', 'tasks:command', 'tasks:stop', 'tasks:unstop',
  'routine:save', 'routine:delete', 'routine:run', 'routine:trigger',
]);
const projectActions = new Set(['list', 'add', 'remove', 'files', 'read', 'write', 'restore', 'run', 'open', 'stop']);
const aiActions = new Set(['ai:providers', 'ai:history', 'ai:clear', 'ai:send', 'ai:cancel', 'ai:credential', 'ai:check']);
const voiceActions = new Set(['voice:list', 'voice:speak', 'voice:stop', 'voice:listen', 'voice:unlisten']);
const allowedVisualStates = new Set(['idle', 'listening', 'thinking', 'speaking', 'sleep']);
const pickers = {
  directory: { properties: ['openDirectory'] },
  executable: { properties: ['openFile'], filters: [{ name: 'Aplicativos do Windows', extensions: ['exe'] }] },
  image: { properties: ['openFile'], filters: [{ name: 'Imagens', extensions: ['jpg', 'jpeg', 'png', 'bmp'] }] },
  document: { properties: ['openFile'], filters: [{ name: 'Documentos', extensions: ['txt', 'md', 'pdf', 'csv', 'json'] }] },
  extension: { properties: ['openFile'], filters: [{ name: 'Manifestos', extensions: ['json'] }] },
};

let dashboard;
let overlay;
let tray;
let settings;
let system;
let tasks;
let ai;
let voice;
const { createStudio } = require('./studio.cjs');
let studio;
let voiceLibrary;
let nativeVoiceMetadata;
let projects;
let extensions;
let permissions;
let filespace;
let inventory;
let coach;
let coachReminders;
let coachSnapshot = { status: 'idle', history: [] };
let localCoachMessages = [];
const coachToasts = new Set();
let runCommand;
let quitting = false;
let latestVisual = { state: 'idle', appearance: {}, behavior: 'roam', paused: false, message: '' };
let pollTimer;
let shortcutScan;
let currentGame = null;
let lastMode = 'full';
let gamerCheck = false;
let trackingPlaytime = false;
let activeWindow;
let foregroundCheck = false;
let overlayReady = false;
let overlayLoadFailed = false;
let overlayRequested = false;
let overlayPlacement = false;
let overlayHoldTimer;
let overlayRenderStatus;
let trayPresentation;
const grants = new Map();
const routineKeys = new Set();
const voiceShortcut = 'CommandOrControl+Shift+Space';
const openShortcut = 'CommandOrControl+Shift+A';
const emergencyShortcut = 'CommandOrControl+Shift+F12';
const dist = path.resolve(__dirname, '..', 'dist');
const appOrigin = 'astras://app';
const overlaySize = { width: 310, height: 310 };
const overlayRenderModes = new Set(['poster', '3d']);
const overlayRenderReasons = new Set([
  'initializing', 'webgl-unavailable', 'model-unavailable', 'render-failed', 'context-lost', 'rendered',
]);
const staticTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.glb': 'model/gltf-binary',
  '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
};

protocol.registerSchemesAsPrivileged([{
  scheme: 'astras', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}]);

function bindAssets() {
  protocol.handle('astras', async request => {
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
    try {
      const address = new URL(request.url);
      if (address.host !== 'app' || address.username || address.password) return new Response(null, { status: 404 });
      const relative = decodeURIComponent(address.pathname);
      if (relative.startsWith('/studio/')) return await studio.stream(request, relative.slice(8));
      const previewId = /^\/voice-preview\/([a-f0-9-]{36})$/u.exec(relative);
      if (previewId) {
        const sample = await voiceLibrary.readSample(previewId[1]);
        if (!sample) return new Response(null, { status: 404 });
        return assetResponse(request, sample.bytes, sample.type);
      }
      if (!/^\/(?:index\.html|renderer\/overlay\.html|icon\.png|assets\/[a-zA-Z0-9_.-]+)$/.test(relative)) {
        return new Response(null, { status: 404 });
      }
      const type = staticTypes[path.extname(relative)];
      if (!type) return new Response(null, { status: 404 });
      const body = await readFile(path.join(dist, relative));
      return assetResponse(request, body, type);
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

function assetResponse(request, body, type) {
  const common = { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' };
  const range = request.headers.get('range');
  if (!range || !type.startsWith('audio/')) {
    return new Response(request.method === 'HEAD' ? null : body, { headers: { ...common, 'Content-Length': String(body.length) } });
  }
  const match = /^bytes=(\d*)-(\d*)$/u.exec(range);
  const start = match?.[1] ? Number(match[1]) : Math.max(0, body.length - Number(match?.[2]));
  const end = match?.[1] && match[2] ? Math.min(Number(match[2]), body.length - 1) : body.length - 1;
  if (!match || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end) {
    return new Response(null, { status: 416, headers: { ...common, 'Content-Range': 'bytes */' + body.length } });
  }
  return new Response(request.method === 'HEAD' ? null : body.subarray(start, end + 1), { status: 206, headers: {
    ...common, 'Accept-Ranges': 'bytes', 'Content-Length': String(end - start + 1),
    'Content-Range': 'bytes ' + start + '-' + end + '/' + body.length,
  } });
}

function emit(window, channel, value) {
  if (window && !window.isDestroyed()) window.webContents.send(channel, value);
}

function secureWindow(window) {
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.on('will-attach-webview', event => event.preventDefault());
}

function preferences(backgroundThrottling = true) {
  return { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false,
    sandbox: true, webSecurity: true, backgroundThrottling, spellcheck: false };
}

function overlayIsVisible() {
  return Boolean(overlayReady && overlay && !overlay.isDestroyed() && overlay.isVisible() && !overlay.isMinimized());
}

function currentOverlayBlock(config) {
  return overlayBlock(config, { foregroundGame: currentGame, requested: overlayRequested });
}

function refreshTray() {
  if (!tray) return;
  const config = settings.get();
  const visible = overlayIsVisible();
  const block = currentOverlayBlock(config);
  const explanation = overlayLoadFailed && !block ? 'Erro ao carregar a janela do mascote'
    : block === 'game' ? 'Mascote oculto durante o jogo'
      : block === 'mode' ? 'Mascote oculto neste modo de exibição' : '';
  const presentation = JSON.stringify([config.mode, visible, config.overlay.compatibleWindow, explanation, coachSnapshot.status]);
  if (presentation === trayPresentation) return;
  trayPresentation = presentation;
  const watching = coachSnapshot.status === 'watching';
  const coaching = watching || coachSnapshot.status === 'paused';
  tray.setToolTip('A.S.T.R.A.S.' + (watching ? ' — Coach observando' : coaching ? ' — Coach pausado' : ''));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir A.S.T.R.A.S.', click: () => setMode('full') },
    { label: 'Alternar voz', click: () => emit(dashboard, 'desktop:voice-toggle') },
    { label: watching ? 'Coach observando a janela' : coaching ? 'Coach pausado' : 'Abrir Coach', click: openCoach },
    ...(coaching ? [{ label: 'Encerrar observação do Coach', click: () => coach?.stop() }] : []),
    { label: 'Mostrar mascote', type: 'checkbox', checked: visible, click: item => {
      if (item.checked) { revealOverlay(); return; }
      overlayRequested = false;
      const result = settings.update({ overlay: { ...settings.get().overlay, enabled: false } }, true);
      if (result.mode === 'mascot') setMode('tray');
      else applyOverlay();
      emit(dashboard, 'settings:update', settings.get());
    } },
    { label: 'Trazer mascote para a tela', click: () => revealOverlay() },
    { label: 'Janela compatível do mascote', type: 'checkbox', checked: config.overlay.compatibleWindow,
      click: item => revealOverlay(item.checked) },
    ...(explanation ? [{ label: explanation, enabled: false }] : []),
    { label: 'Modo de exibição', submenu: Object.entries(modes).map(([mode, label]) => ({
      type: 'radio', checked: config.mode === mode, label, click: () => setMode(mode),
    })) },
    { type: 'separator' },
    { label: 'Interromper atividades', click: () => emergency().catch(console.error) },
    { label: 'Sair', click: () => app.quit() },
  ]));
}

function createDashboard() {
  dashboard = new BrowserWindow({
    title: 'A.S.T.R.A.S. Community', width: 1280, height: 850, minWidth: 365, minHeight: 130,
    show: false, backgroundColor: '#0a0e19', autoHideMenuBar: true, webPreferences: preferences(),
  });
  secureWindow(dashboard);
  dashboard.on('close', event => {
    if (quitting || !tray) return;
    event.preventDefault();
    setMode('tray');
  });
  dashboard.webContents.on('did-finish-load', () => {
    const saved = settings.get().mode;
    setMode(process.argv.includes('--login') ? 'tray' : Object.hasOwn(modes, saved) ? saved : 'full', false);
    if (process.argv.includes('--self-test')) {
      const report = { electron: process.versions.electron, platform: process.platform };
      dashboard.webContents.executeJavaScript(`Promise.all([
        window.astras.invoke('desktop:info'),
        window.astras.invoke('settings:get'),
        window.astras.invoke('system:telemetry'),
        window.astras.invoke('tasks:list'),
        window.astras.invoke('vision:sources').catch(error => error.message),
        window.astras.invoke('system:unknown').catch(error => error.message)
      ]).then(([desktop, settings, telemetry, activity, screenConsent, invalidAction]) => ({
        native: desktop.native, provider: settings.provider, cpuThreads: telemetry.cpu.threads,
        activity: Array.isArray(activity.tasks), screenConsent, invalidAction,
        title: document.title
      }))`).then(result => {
        console.log(JSON.stringify({ ...report, ...result }));
        if (!result.native || !result.activity || !result.cpuThreads ||
            typeof result.screenConsent !== 'string' || typeof result.invalidAction !== 'string') app.exit(1);
        else app.quit();
      }).catch(error => { console.error(error); app.exit(1); });
    }
  });
  dashboard.loadURL(appOrigin + '/index.html').catch(error => { console.error(error); app.exit(1); });
}

function createOverlay() {
  const { workArea } = screen.getPrimaryDisplay();
  const { compatibleWindow, alwaysOnTop } = settings.get().overlay;
  const window = new BrowserWindow({
    ...clampPosition(workArea, overlaySize, { x: workArea.x + workArea.width - 340, y: workArea.y + workArea.height - 360 }),
    ...overlaySize, frame: false, transparent: !compatibleWindow, hasShadow: compatibleWindow, show: false,
    skipTaskbar: true, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, alwaysOnTop,
    backgroundColor: compatibleWindow ? '#101a2b' : '#00000000', webPreferences: preferences(false),
  });
  overlay = window;
  overlayReady = false;
  overlayRenderStatus = undefined;
  secureWindow(window);
  const failed = error => {
    if (overlay !== window || quitting) return;
    console.error('Janela do mascote interrompida:', error);
    overlayLoadFailed = true;
    window.destroy();
    refreshTray();
  };
  window.webContents.on('did-finish-load', () => {
    if (overlay !== window) return;
    overlayReady = true;
    applyOverlay();
  });
  window.webContents.on('render-process-gone', (_event, info) => failed(info.reason));
  window.on('closed', () => {
    if (overlay === window) {
      overlay = null;
      overlayReady = false;
      refreshTray();
    }
  });
  window.loadURL(appOrigin + '/renderer/overlay.html' + (compatibleWindow ? '?solid=1' : '')).catch(failed);
}

function recoverOverlayPosition(force = false) {
  if (!overlay || overlay.isDestroyed() || !overlayReady) return;
  const bounds = overlay.getBounds();
  if (!force && isInWorkArea(bounds, screen.getAllDisplays().map(display => display.workArea))) return;
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const { x, y } = centerIn(workArea, bounds);
  overlay.setPosition(x, y);
}

function revealOverlay(compatibleWindow = settings.get().overlay.compatibleWindow) {
  const config = settings.get();
  const result = settings.update({ overlay: { ...config.overlay, enabled: true, compatibleWindow } }, true);
  overlayRequested = true;
  overlayPlacement = true;
  overlayLoadFailed = false;
  if (config.overlay.compatibleWindow !== compatibleWindow && overlay && !overlay.isDestroyed()) overlay.destroy();
  clearTimeout(overlayHoldTimer);
  overlayHoldTimer = setTimeout(() => {
    overlayHoldTimer = undefined;
    applyOverlay();
  }, 5500);
  overlayHoldTimer.unref();
  applyOverlay();
  emit(dashboard, 'settings:update', result);
  return { requested: true, compatibleWindow };
}

function applyOverlay() {
  if (quitting) return;
  const config = settings.get();
  const active = !currentOverlayBlock(config);
  if (active && (!overlay || overlay.isDestroyed()) && !overlayLoadFailed) createOverlay();
  if (!overlay || overlay.isDestroyed() || !overlayReady) { refreshTray(); return; }
  overlay.setAlwaysOnTop(config.overlay.alwaysOnTop, 'floating');
  overlay.setIgnoreMouseEvents(config.overlay.clickThrough, { forward: true });
  if (active) {
    if (overlay.isMinimized()) overlay.restore();
    if (!overlayIsVisible() || overlayPlacement) recoverOverlayPosition(overlayPlacement);
    if (!overlayIsVisible()) overlay.showInactive();
    if (overlayPlacement) overlay.moveTop();
    overlayPlacement = false;
  } else if (overlay.isVisible()) overlay.hide();
  emit(overlay, 'overlay:state', { ...latestVisual, suspended: !active, clickThrough: config.overlay.clickThrough,
    paused: latestVisual.paused || Boolean(overlayHoldTimer) });
  refreshTray();
}

function setOverlayVisual(patch) {
  latestVisual = { ...latestVisual, ...patch };
  applyOverlay();
  delete latestVisual.motion;
}

const overlayActions = new Set(['greet', 'listen', 'walk', 'pause', 'resume', 'open', 'stopSpeech', 'stopCoach']);

async function interactWithMascot(kind) {
  if (!overlayActions.has(kind)) throw new Error('Interação indisponível.');
  if (kind === 'stopCoach') {
    coach?.stop();
    return { coachStatus: 'idle', text: 'Observação encerrada.' };
  }
  if (kind === 'open') {
    setMode('full');
    return { opened: true };
  }
  if (kind === 'listen') {
    const configured = settings.get().voiceEnabled;
    if (!configured) {
      setMode('full');
      emit(dashboard, 'desktop:mascot-listen', { configured: false });
      return { text: 'Ative o microfone em Configurações → Voz.' };
    }
    emit(dashboard, 'desktop:mascot-listen', { configured: true });
    return { text: 'Preparando o microfone…' };
  }
  if (kind === 'stopSpeech') {
    emit(dashboard, 'desktop:mascot-stop');
    await voice.invoke('voice:stop');
    setOverlayVisual({ state: 'idle', message: 'Áudio interrompido.' });
    return { text: latestVisual.message };
  }
  if (kind === 'pause' || kind === 'resume' || kind === 'walk') {
    clearTimeout(overlayHoldTimer);
    overlayHoldTimer = undefined;
    const paused = kind === 'pause';
    const text = paused ? 'Vou descansar aqui.' : kind === 'walk' ? 'Vamos dar uma volta.' : 'Voltei a circular.';
    setOverlayVisual({ paused, message: text, ...(kind === 'walk' && { motion: 'walk' }) });
    return { text, paused };
  }
  const config = settings.get();
  const name = typeof config.userName === 'string' ? config.userName.trim().slice(0, 48) : '';
  if (process.platform === 'win32' && !nativeVoiceMetadata && !config.voice?.voiceId?.startsWith('piper:')
    && (!config.voice?.agreement || config.voice.agreement === 'auto')) await readVoiceChoices().catch(() => {});
  const text = spokenGreeting(effectiveVoiceAgreement(config.voice), name);
  setOverlayVisual({ message: text, motion: 'wave' });
  if (latestVisual.state === 'listening' || latestVisual.state === 'thinking') return { text, spoken: false };
  try {
    const options = config.voice && typeof config.voice === 'object' ? config.voice : {};
    const result = await voice.invoke('voice:speak', { ...options, text, waitForStart: true });
    return { text, spoken: result?.ok === true };
  } catch (err) {
    const feedback = err.message || 'A voz do Windows está indisponível.';
    setOverlayVisual({ message: text + ' ' + feedback });
    return { text, spoken: false, feedback };
  }
}

function watchDesktop() {
  let ticks = 0;
  pollTimer = setInterval(() => {
    if (overlayIsVisible()) {
      emit(overlay, 'overlay:cursor', {
        ...screen.getCursorScreenPoint(), window: overlay.getBounds(),
        monitors: screen.getAllDisplays().map(display => ({ id: display.id, ...display.workArea })),
        activeWindow,
      });
      if (ticks % 16 === 0 && latestVisual.behavior === 'window' && !foregroundCheck
          && typeof system.activeWindowBounds === 'function') {
        foregroundCheck = true;
        system.activeWindowBounds().then(bounds => {
          if (!bounds || bounds.pid === process.pid) { activeWindow = undefined; return; }
          const origin = screen.screenToDipPoint({ x: bounds.x, y: bounds.y });
          const end = screen.screenToDipPoint({ x: bounds.x + bounds.width, y: bounds.y + bounds.height });
          activeWindow = { ...origin, width: end.x - origin.x, height: end.y - origin.y };
        }).catch(() => { activeWindow = undefined; }).finally(() => { foregroundCheck = false; });
      }
    }
    const config = settings.get();
    const enabled = (config.overlay.enabled || config.mode === 'mascot');
    if (++ticks % 27 === 1 && typeof system.foregroundGame === 'function' && !gamerCheck
      && enabled && config.overlay.autoHideGaming) {
      gamerCheck = true;
      Promise.resolve().then(() => system.foregroundGame()).catch(() => null).then(name => {
        if (name !== currentGame) { currentGame = name; applyOverlay(); }
      }).finally(() => { gamerCheck = false; });
    }
    if (ticks % 180 === 1 && typeof system.runningGame === 'function' && !trackingPlaytime
      && enabled && config.overlay.autoHideGaming) {
      trackingPlaytime = true;
      Promise.resolve().then(() => system.runningGame()).catch(() => {}).finally(() => { trackingPlaytime = false; });
    }
    if (ticks % 27 === 0 && overlayReady && !currentOverlayBlock(config) && !overlayIsVisible()) {
      applyOverlay();
    }
  }, 110);
  pollTimer.unref();
}

function setMode(mode, persist = true) {
  if (!Object.hasOwn(modes, mode)) throw new Error('Modo de exibição desconhecido.');
  if (mode !== lastMode) overlayRequested = false;
  if (persist) settings.update({ mode }, true);
  const hidden = ['tray', 'mascot', 'invisible', 'voice'].includes(mode) && tray;
  if (hidden) dashboard.hide();
  else {
    const area = screen.getDisplayMatching(dashboard.getBounds()).workArea;
    const bounds = {
      full: [Math.min(1280, area.width), Math.min(850, area.height)],
      mini: [490, 590], floating: [625, 280], sidebar: [440, area.height], compact: [575, 190],
      gamer: [650, 430],
    };
    const [defaultWidth, defaultHeight] = bounds[mode] || bounds.full;
    const width = Math.min(defaultWidth, area.width);
    const height = Math.min(defaultHeight, area.height);
    if (mode !== lastMode || !dashboard.isVisible()) {
      if (dashboard.isMaximized()) dashboard.unmaximize();
      dashboard.setBounds({
        x: mode === 'sidebar' ? area.x + area.width - width : area.x + Math.round((area.width - width) / 2),
        y: mode === 'floating' || mode === 'compact' ? area.y + area.height - height - 10
          : area.y + Math.round((area.height - height) / 2),
        width, height,
      });
    }
    dashboard.setAlwaysOnTop(['floating', 'compact', 'sidebar'].includes(mode), 'floating');
    dashboard.show();
  }
  lastMode = mode;
  emit(dashboard, 'desktop:mode-changed', mode);
  applyOverlay();
  refreshTray();
  return { mode };
}

function picked(kind, filename) {
  return typeof filename === 'string' && grants.get(kind)?.has(path.resolve(filename));
}

async function confirm(message, detail) {
  const options = { type: 'warning', title: 'A.S.T.R.A.S.', message, detail: String(detail || '').slice(0, 1300),
    buttons: ['Cancelar', 'Confirmar'], defaultId: 0, cancelId: 0, noLink: true };
  const parent = dashboard?.isVisible() ? dashboard : overlay?.isVisible() ? overlay : null;
  const result = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
  return result.response === 1;
}

function permitPicker(kind, filename) {
  if (!picked(kind, filename)) throw new Error('Selecione um item no seletor do sistema.');
}

async function updateSettings(patch) {
  if (patch?.screenCapture === true && !settings.get().screenCapture
      && !await confirm('Autorizar captura de tela?', 'O A.S.T.R.A.S. só captura uma fonte quando você solicita. O envio a um provedor de IA é uma ação separada.')) {
    throw new Error('Permissão de captura não concedida.');
  }
  const compareProvider = coachSnapshot.status !== 'idle' && ['provider', 'model', 'localEndpoint', 'autoModel']
    .some(name => Object.hasOwn(patch, name));
  const previousCoachProvider = compareProvider ? ai.describeCoach().identity : undefined;
  const previous = settings.get();
  const result = settings.update(patch);
  if (previous.voiceEnabled && !result.voiceEnabled) studio?.stopMicrophone();
  if (previous.screenCapture && (!result.screenCapture || JSON.stringify(previous.excludedApps) !== JSON.stringify(result.excludedApps))) studio?.stop();
  if (!result.screenCapture && (coachSnapshot.status !== 'idle' || coachSnapshot.busy)) {
    coach?.stop('A captura de tela foi desativada.');
  }
  else if (compareProvider && previousCoachProvider !== ai.describeCoach().identity) {
    coach?.stop('O provedor ou modelo mudou. Selecione a janela novamente.');
  }
  if (typeof patch.launchAtLogin === 'boolean' && process.platform === 'win32' && app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: result.launchAtLogin, args: ['--login'] });
  }
  if (patch.mascot && typeof patch.mascot === 'object') {
    latestVisual = { ...latestVisual, appearance: result.mascot, behavior: result.mascot.behavior || latestVisual.behavior };
    applyOverlay();
  }
  emit(dashboard, 'settings:update', result);
  return result;
}

async function callSystem(name, payload) {
  if (!systemActions.has(name)) throw new Error('Ação do sistema indisponível.');
  const check = () => {
    if (systemEffects.has(name)) permissions.assertActive();
    if (Object.hasOwn(directCapabilities, name)) permissions.requireCapability(directCapabilities[name]);
    if (name === 'programs:inspect') {
      permissions.assertActive();
      permissions.requireCapability('programs:read');
    }
  };
  check();
  if (name === 'games:add') permitPicker('executable', payload.executable);
  if (name === 'desktop:wallpaper') permitPicker('image', payload.path);
  if (name.startsWith('files:')) permitPicker('directory', payload.directory);
  if (name === 'shortcuts:open') {
    const shortcut = system.describeShortcut(payload.id);
    const detail = shortcut.target ? shortcut.name + '\n' + shortcut.target : shortcut.name;
    if (!await confirm('Abrir o aplicativo deste atalho?', detail)) throw new Error('Ação cancelada.');
  }
  if (name === 'programs:close') {
    const selected = system.describeProgram(payload.id);
    if (!selected?.canClose) throw new Error('Esta janela não pode ser fechada pelo assistente.');
    if (!await confirm('Solicitar o fechamento da janela?', selected.title + '\n' +
      'Salve seu trabalho. O programa pode exibir o próprio aviso de alterações.')) throw new Error('Ação cancelada.');
  }
  const guarded = ['power:set', 'power:restore', 'desktop:wallpaper', 'desktop:wallpaperRestore',
    'desktop:icons', 'files:write', 'files:rename', 'workstation:lock', 'temp:quarantine', 'temp:restore', 'temp:purge'];
  if (guarded.includes(name)) {
    const descriptions = {
      'power:set': 'Ativar perfil de energia', 'power:restore': 'Restaurar perfil de energia',
      'desktop:wallpaper': 'Alterar papel de parede', 'desktop:wallpaperRestore': 'Restaurar papel de parede',
      'desktop:icons': 'Alterar a visibilidade dos ícones da área de trabalho',
      'files:write': 'Criar arquivo na pasta escolhida', 'files:rename': 'Renomear arquivo na pasta escolhida',
      'workstation:lock': 'Bloquear o computador',
      'temp:quarantine': 'Mover os temporários selecionados para quarentena',
      'temp:restore': 'Restaurar temporários da quarentena',
      'temp:purge': 'Excluir temporários da quarentena definitivamente',
    };
    const detail = name === 'temp:quarantine' && Array.isArray(payload.names)
      ? payload.names.slice(0, 12).join('\n') + (payload.names.length > 12 ? '\n…' : '')
      : [payload.path, payload.name, payload.oldName, payload.id].find(item => typeof item === 'string');
    if (!await confirm(descriptions[name] + '?', detail)) throw new Error('Ação cancelada.');
  }
  check();
  return system.invoke(name, payload);
}

const toolSystemActions = {
  openApp: 'apps:open', openService: 'apps:open', launchGame: 'games:launch',
  setVolume: 'audio:set', setPowerProfile: 'power:set', inspectSystem: 'telemetry',
  arrangeWindows: 'windows:arrange', readVolume: 'audio:get',
};

async function runTaskAction(action, payload, { signal } = {}) {
  permissions.assertActive();
  const operationSignal = signal ? AbortSignal.any([signal, permissions.signal()]) : permissions.signal();
  operationSignal.throwIfAborted();
  if (action === 'listFolder' || action === 'findFiles') {
    const result = await filespace.invoke(action === 'listFolder' ? 'filespace:list' : 'filespace:search',
      { scopeId: payload.folder, ...(action === 'findFiles' && { query: payload.query }) }, { signal: operationSignal });
    const entries = result.entries ?? result.matches ?? result.files ?? result.results;
    if (!Array.isArray(entries)) throw new Error('A leitura da pasta não retornou resultados válidos.');
    return { count: entries.length, nomes: entries.slice(0, 25).map(item => item.name ?? item.path), limitado: Boolean(result.truncated) };
  }
  if (action === 'createFolder') {
    return filespace.executeAuthorized({ scopeId: payload.folder, operation: 'mkdir', name: payload.name }, { signal: operationSignal });
  }
  if (action === 'listOpenWindows') {
    const report = await system.invoke('programs:list', {});
    if (!report.supported) throw new Error('A consulta de janelas está disponível no Windows.');
    return { total: report.programs.length, travadas: report.programs.filter(item => item.status === 'notResponding').length };
  }
  if (action === 'notify') {
    if (!Notification.isSupported()) throw new Error('Notificações locais indisponíveis.');
    new Notification({ title: payload.title, body: payload.message }).show();
    return { notified: true };
  }
  if (!Object.hasOwn(toolSystemActions, action)) throw new Error('Ferramenta indisponível.');
  const result = await system.invoke(toolSystemActions[action], action === 'setPowerProfile' ? { id: payload.profile } : payload);
  operationSignal.throwIfAborted();
  if (result?.ok === false) throw new Error('O sistema não confirmou a ação.');
  if (action === 'setVolume') {
    const effective = await system.invoke('audio:get', {});
    if (Math.abs(effective.value - payload.value) > 1) throw new Error('O volume aplicado ficou diferente do solicitado.');
    return effective;
  }
  return result;
}

function syncShortcuts(snapshot) {
  for (const key of routineKeys) globalShortcut.unregister(key);
  routineKeys.clear();
  for (const routine of snapshot.routines) {
    const key = routine.trigger.shortcut;
    if (!routine.enabled || routine.trigger.type !== 'shortcut' || !key || routineKeys.has(key)
        || globalShortcut.isRegistered(key)) continue;
    try {
      if (globalShortcut.register(key, () => Promise.resolve()
        .then(() => tasks.invoke('routine:trigger', { type: 'shortcut', value: key })).catch(console.error))) {
        routineKeys.add(key);
      }
    } catch (error) { console.error('Atalho de rotina indisponível:', error.message); }
  }
}

async function emergency() {
  studio?.stop();
  coach?.stop('Observação interrompida pela parada de emergência.');
  projects.stopAll();
  const permissionStop = Promise.resolve().then(() => permissions.stop());
  const results = await Promise.allSettled([
    permissionStop, Promise.resolve().then(() => tasks.invoke('tasks:stop')),
    ai.invoke('ai:cancel'), voice.invoke('voice:stop'), voice.invoke('voice:unlisten'),
  ]);
  overlayRequested = false;
  overlayPlacement = false;
  clearTimeout(overlayHoldTimer);
  overlayHoldTimer = undefined;
  settings.update({ overlay: { ...settings.get().overlay, enabled: false } }, true);
  if (settings.get().mode === 'mascot') setMode('tray');
  latestVisual.state = 'idle';
  applyOverlay();
  if (results[0].status === 'rejected') throw results[0].reason;
  if (results[1].status === 'rejected') throw results[1].reason;
  return { stopped: true };
}

async function changePermissions(action, payload) {
  if (action === 'permissions:get') return permissions.snapshot();
  if (action === 'permissions:addFolder') {
    const access = payload.access;
    if (!['read', 'write'].includes(access)) throw new Error('Escolha leitura ou leitura e escrita.');
    const { canceled, filePaths } = await dialog.showOpenDialog(dashboard, pickers.directory);
    if (canceled || !filePaths[0]) return permissions.snapshot();
    const folder = permissions.inspectFolder(filePaths[0]);
    const heading = access === 'write' ? 'Autorizar leitura e alterações nesta pasta?' : 'Autorizar leitura desta pasta?';
    if (!await confirm(heading, folder.path)) return permissions.snapshot();
    return permissions.addFolder(folder.path, access, folder);
  }
  if (action === 'permissions:removeFolder') return permissions.removeFolder(payload.id);
  if (action === 'permissions:capability') {
    const labels = {
      'files:read': 'Permitir que tarefas consultem pastas autorizadas?',
      'files:write': 'Permitir que tarefas criem subpastas nas pastas autorizadas para escrita?',
      'programs:control': 'Permitir o controle dos programas compatíveis?',
      'vision:structure': 'Permitir a leitura da estrutura das janelas compatíveis?',
    };
    if (payload.enabled === true && !permissions.snapshot().capabilities[payload.id] && Object.hasOwn(labels, payload.id)
      && !await confirm(labels[payload.id], ['files:read', 'files:write'].includes(payload.id)
        ? 'O planejamento pode compartilhar os nomes das pastas autorizadas com o provedor de IA configurado. O conteúdo dos arquivos permanece local.'
        : 'Você pode revogar esta permissão a qualquer momento.')) return permissions.snapshot();
    return permissions.setCapability(payload.id, payload.enabled);
  }
  if (action === 'permissions:mode') {
    if (payload.mode === 'autonomous' && permissions.snapshot().mode !== 'autonomous' &&
      !await confirm('Ativar o modo autônomo?', 'As tarefas podem combinar as ferramentas habilitadas. Alterações sensíveis continuam aguardando sua aprovação.')) return permissions.snapshot();
    return permissions.setMode(payload.mode);
  }
  if (action === 'permissions:rearm') {
    await tasks.invoke('tasks:unstop');
    const state = permissions.rearm();
    coachReminders?.checkDue();
    return state;
  }
  throw new Error('Operação de permissão indisponível.');
}

async function screenVision(action, payload) {
  permissions.assertActive();
  const config = settings.get();
  if (!config.screenCapture) throw new Error('Ative e autorize a captura de tela em Privacidade.');
  const excluded = config.excludedApps.map(name => name.trim().toLocaleLowerCase('pt-BR')).filter(Boolean);
  const sources = await desktopCapturer.getSources({
    types: excluded.length ? ['window'] : ['screen', 'window'],
    thumbnailSize: action === 'vision:sources' ? { width: 0, height: 0 } : { width: 1600, height: 1000 },
  });
  permissions.assertActive();
  if (!settings.get().screenCapture) throw new Error('A captura de tela foi desativada.');
  const visible = sources.filter(source => !excluded.some(name => source.name.toLocaleLowerCase('pt-BR').includes(name)));
  if (action === 'vision:sources') return visible.map(({ id, name }) => ({ id, name }));
  const selected = visible.find(source => source.id === payload.id);
  if (!selected || selected.thumbnail.isEmpty()) throw new Error('Fonte indisponível. Selecione uma janela visível.');
  return { dataUrl: selected.thumbnail.toDataURL(), name: selected.name };
}

function openCoach() {
  if (!dashboard || dashboard.isDestroyed()) return;
  setMode('full');
  emit(dashboard, 'desktop:navigate', 'coach');
}

function setupCoachNotifications() {
  if (process.platform !== 'win32') return;
  const id = 'app.astras.desktop';
  app.setAppUserModelId(id);
  if (!app.isPackaged) return;
  const shortcut = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'A.S.T.R.A.S. Community.lnk');
  try {
    const details = shell.readShortcutLink(shortcut);
    if (path.relative(details.target, process.execPath) === '' && details.appUserModelId !== id) {
      shell.writeShortcutLink(shortcut, 'update', { appUserModelId: id });
    }
  } catch {
    // Portable copies and Start Menu folders redirected by Windows may lack this shortcut.
  }
}

function coachView(snapshot = coachSnapshot) {
  return { ...snapshot, reminders: coachReminders?.snapshot() ?? [],
    history: [...(snapshot.history ?? []), ...localCoachMessages]
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-46) };
}

function publishCoach(snapshot = coachSnapshot) {
  const previous = coachSnapshot.status;
  coachSnapshot = snapshot;
  emit(dashboard, 'coach:update', coachView());
  if (previous !== snapshot.status) setOverlayVisual({ coachStatus: snapshot.status });
}

function showCoachNotification(text) {
  if (permissions.snapshot().emergency || !permissions.snapshot().capabilities.notifications) return;
  setOverlayVisual({ message: text });
  if (!Notification.isSupported()) return;
  try {
    const toast = new Notification({ title: 'A.S.T.R.A.S. · Coach', body: text.slice(0, 360) });
    if (coachToasts.size >= 12) coachToasts.delete(coachToasts.values().next().value);
    coachToasts.add(toast);
    toast.once('click', openCoach);
    toast.once('close', () => coachToasts.delete(toast));
    toast.once('failed', () => coachToasts.delete(toast));
    toast.show();
  } catch {
    // The same message remains available in the local Coach panel.
  }
}

function addCoachMessage(value) {
  const text = reminderText(value);
  localCoachMessages.push({ id: randomUUID(), text, at: new Date().toISOString(), kind: 'local' });
  localCoachMessages = localCoachMessages.slice(-24);
  showCoachNotification(text);
  publishCoach();
}

function coachPermission(signal) {
  permissions.assertActive();
  signal?.throwIfAborted();
  const config = settings.get();
  if (!config.screenCapture) throw new Error('Autorize a captura de tela em Configurações → Privacidade.');
  return config.excludedApps.map(name => name.trim().toLocaleLowerCase('pt-BR')).filter(Boolean);
}

function excludedCoachSource(source, excluded, appName = '') {
  const title = source.name.toLocaleLowerCase('pt-BR');
  const appTitle = appName.toLocaleLowerCase('pt-BR');
  return /a\.s\.t\.r\.a\.s\./i.test(title) || excluded.some(value => title.includes(value) || appTitle.includes(value));
}

async function coachSources(thumbnailSize, signal) {
  coachPermission(signal);
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize, fetchWindowIcons: false });
  const excluded = coachPermission(signal);
  return sources.filter(source => source.id.startsWith('window:') && !excludedCoachSource(source, excluded));
}

async function prepareCoach(payload, { signal } = {}) {
  const provider = ai.describeCoach();
  if (!provider.configured) throw new Error('Configure um provedor e um modelo que aceite imagens em Configurações → IA.');
  if (provider.remote && payload.allowRemote !== true) throw new Error('Autorize o envio ao provedor para esta sessão.');
  const source = (await coachSources({ width: 0, height: 0 }, signal)).find(window => window.id === payload.sourceId);
  if (!source) throw new Error('Selecione uma janela disponível na lista.');
  const owner = process.platform === 'win32' ? await system.captureWindowIdentity(source.id) : null;
  if (process.platform === 'win32' && !owner) throw new Error('Selecione uma janela cuja identidade o Windows consiga verificar.');
  if (excludedCoachSource(source, coachPermission(signal), owner?.app)) throw new Error('Essa janela está excluída da captura.');
  if (provider.remote && !await confirm('Enviar imagens da janela escolhida ao provedor de IA?',
    source.name + ' → ' + provider.name + ' (' + provider.model + ')\nA observação continua com o app na bandeja. As análises podem gerar cobranças do provedor.')) {
    throw new Error('A observação não foi autorizada.');
  }
  coachPermission(signal);
  if (ai.describeCoach().identity !== provider.identity) throw new Error('A configuração da IA mudou. Inicie outra sessão.');
  return { sourceId: source.id, sourceName: source.name, windowIdentity: owner?.identity,
    provider: provider.name, providerId: provider.id, model: provider.model, remote: provider.remote,
    providerIdentity: provider.identity };
}

async function captureCoach(session, { signal } = {}) {
  const excluded = coachPermission(signal);
  if (ai.describeCoach().identity !== session.providerIdentity) throw new Error('A configuração da IA mudou. Inicie outra sessão.');
  const verifyOwner = async () => {
    const current = await system.captureWindowIdentity(session.sourceId);
    if (current?.identity !== session.windowIdentity) throw new Error('A janela mudou ou foi fechada. Selecione a janela novamente.');
    return current;
  };
  if (session.windowIdentity) await verifyOwner();
  const source = (await coachSources({ width: 1280, height: 800 }, signal)).find(window => window.id === session.sourceId);
  if (!source || (!session.windowIdentity && source.name !== session.sourceName)) {
    throw new Error('A janela mudou ou foi fechada. Selecione a janela novamente.');
  }
  const owner = session.windowIdentity ? await verifyOwner() : null;
  if (excludedCoachSource(source, [...excluded, ...coachPermission(signal)], owner?.app)) {
    throw new Error('Essa janela está excluída da captura.');
  }
  if (source.thumbnail.isEmpty()) throw new Error('A janela não retornou uma imagem. Confira se ela está visível.');
  return { dataUrl: 'data:image/jpeg;base64,' + source.thumbnail.toJPEG(84).toString('base64'), name: source.name };
}

async function callCoach(action, payload) {
  if (action === 'coach:status') return coachView();
  if (action === 'coach:sources') return (await coachSources({ width: 0, height: 0 }))
    .map(({ id, name }) => ({ id, name }));
  if (action === 'coach:provider') {
    const { id, name, model, remote, configured } = ai.describeCoach();
    return { id, name, model, remote, configured };
  }
  if (action === 'coach:reminder') {
    permissions.assertActive();
    coachReminders.add(payload);
    return coachView();
  }
  if (action === 'coach:cancelReminder') {
    coachReminders.cancel(payload.id);
    return coachView();
  }
  if (action === 'coach:message') {
    permissions.assertActive();
    addCoachMessage(payload.text);
    return coachView();
  }
  if (!coachActions.has(action)) throw new Error('Ação do Coach indisponível.');
  if (action === 'coach:clear') localCoachMessages = [];
  const result = await coach.invoke(action, payload);
  return coachView(result);
}

function effectiveVoiceAgreement(options = {}) {
  const selected = options?.voiceId;
  const voices = nativeVoiceMetadata?.voices ?? [];
  const locale = String(options?.locale || 'pt-br').toLowerCase();
  const voiceMatches = selected ? voices.find(item => item.id === selected)
    : voices.find(item => String(item.lang).toLowerCase() === locale);
  return voiceAgreement(options?.agreement, voiceLibrary?.modelGender(selected) || voiceMatches?.gender);
}

async function readVoiceChoices() {
  const [native, library] = await Promise.all([voice.invoke('voice:list'), voiceLibrary.snapshot()]);
  nativeVoiceMetadata = native;
  const piper = library.piperConfigured
    ? library.models.map(({ locale, ...entry }) => ({ ...entry, lang: locale, engine: 'piper', local: true }))
    : [];
  return { ...native, available: native.available || Boolean(piper.length), voices: [...(native.voices ?? []), ...piper] };
}

async function pickVoiceFile(name, extensions) {
  const result = await dialog.showOpenDialog(dashboard, { properties: ['openFile'], filters: [{ name, extensions }] });
  return result.canceled ? null : result.filePaths[0] ?? null;
}

async function callVoiceLibrary(action, payload) {
  if (action === 'voices:library') return voiceLibrary.snapshot();
  if (action === 'voices:sample') return voiceLibrary.sampleUrl(payload.id);
  if (action === 'voices:importSample') {
    const sample = await pickVoiceFile('Amostra de voz', ['mp3', 'wav', 'ogg']);
    return sample ? voiceLibrary.importSample(sample) : voiceLibrary.snapshot();
  }
  if (action === 'voices:configurePiper') {
    const engine = await pickVoiceFile('Piper para Windows', ['exe']);
    if (!engine || !await confirm('Usar esta instalação do Piper?', engine + '\nO A.S.T.R.A.S. executará o Piper localmente para sintetizar a fala.')) {
      return voiceLibrary.snapshot();
    }
    return voiceLibrary.configure(engine);
  }
  if (action === 'voices:importModel') {
    const model = await pickVoiceFile('Modelo de voz Piper', ['onnx']);
    if (!model) return voiceLibrary.snapshot();
    const config = await pickVoiceFile('Configuração do mesmo modelo (.onnx.json)', ['json']);
    return config ? voiceLibrary.importModel(model, config, payload) : voiceLibrary.snapshot();
  }
  if (action === 'voices:remove') {
    const config = settings.get();
    const result = await voiceLibrary.remove(payload.id);
    if (config.voice?.voiceId === payload.id) {
      await voice.invoke('voice:stop');
      const restored = settings.update({ voice: { ...config.voice, voiceId: '' } });
      emit(dashboard, 'settings:update', restored);
    }
    return result;
  }
  throw new Error('Operação da biblioteca de voz indisponível.');
}

async function dispatch(action, payload) {
  if (action.startsWith('studio:')) return studio.invoke(action.slice(7), payload);
  if (action.startsWith('voices:')) return callVoiceLibrary(action, payload);
  if (action.startsWith('coach:')) return callCoach(action, payload);
  if (action.startsWith('permissions:')) return changePermissions(action, payload);
  if (filespaceActions.has(action)) return filespace.invoke(action, payload, { signal: permissions.signal() });
  if (inventoryActions.has(action)) return inventory.invoke(action, payload, { signal: permissions.signal() });
  if (action === 'settings:get') return settings.get();
  if (action === 'settings:set') return updateSettings(payload);
  if (action === 'desktop:info') return { native: true, platform: process.platform, version: app.getVersion() };
  if (action === 'desktop:mode') return setMode(payload.mode);
  if (action === 'desktop:command') {
    const intent = localCoachIntent(payload.text);
    if (intent) {
      try {
        await callCoach('coach:' + intent.action, intent);
        const text = intent.action === 'stop' ? 'Observação encerrada.' : intent.action === 'reminder'
          ? 'Lembrete programado no A.S.T.R.A.S.' : 'Mensagem registrada no Coach.';
        return { handled: true, ok: true, text };
      } catch (err) { return { handled: true, ok: false, text: err.message }; }
    }
    const goal = typeof payload.text === 'string' && /^(?:astr[aá]s[ ,]+)?(?:execute (?:uma |a )?tarefa|planeje e execute|tarefa)[:\s]+([\s\S]+)/iu.exec(payload.text.trim());
    if (goal) {
      try {
        permissions.assertActive();
        await tasks.invoke('tasks:create', { goal: goal[1] });
        return { handled: true, ok: true, text: 'Objetivo enviado. Acompanhe a execução e as aprovações em Atividades.' };
      } catch (err) { return { handled: true, ok: false, text: err.message }; }
    }
    return runCommand(payload.text);
  }
  if (action === 'desktop:link') {
    permissions.assertActive();
    permissions.requireCapability('services:open');
    if (!Object.hasOwn(webApps, payload.id)) throw new Error('Serviço indisponível.');
    await shell.openExternal(webApps[payload.id]);
    return { opened: true };
  }
  if (action === 'desktop:emergency') return emergency();
  if (action === 'desktop:pick') {
    if (!Object.hasOwn(pickers, payload.kind)) throw new Error('Tipo de seleção indisponível.');
    const { canceled, filePaths } = await dialog.showOpenDialog(dashboard, pickers[payload.kind]);
    if (canceled || !filePaths[0]) return null;
    const list = grants.get(payload.kind) || new Set();
    list.add(path.resolve(filePaths[0]));
    grants.set(payload.kind, list);
    return filePaths[0];
  }
  if (action === 'desktop:overlay') {
    const current = settings.get();
    const wasEnabled = current.overlay.enabled;
    const wasCompatible = current.overlay.compatibleWindow;
    for (const key of Object.keys(current.overlay)) {
      if (typeof payload[key] === 'boolean') current.overlay[key] = payload[key];
    }
    const updated = settings.update({ overlay: current.overlay }, true);
    if (!current.overlay.enabled) overlayRequested = false;
    if (wasCompatible !== current.overlay.compatibleWindow && overlay && !overlay.isDestroyed()) overlay.destroy();
    if (!wasEnabled && current.overlay.enabled) revealOverlay();
    else {
      if (!current.overlay.enabled && current.mode === 'mascot') setMode('tray');
      else applyOverlay();
      emit(dashboard, 'settings:update', settings.get());
    }
    return { ...updated, mode: settings.get().mode };
  }
  if (action === 'desktop:overlayReveal') return revealOverlay();
  if (action === 'desktop:overlayStatus') {
    return { visible: overlayIsVisible(), blockedBy: currentOverlayBlock(settings.get()), loadFailed: overlayLoadFailed,
      render: overlayRenderStatus ?? null };
  }
  if (action === 'overlay:visual') {
    const patch = {};
    if (allowedVisualStates.has(payload.state)) patch.state = payload.state;
    if (typeof payload.motion === 'string' && payload.motion.length < 32) patch.motion = payload.motion;
    if (typeof payload.behavior === 'string' && payload.behavior.length < 32) patch.behavior = payload.behavior;
    if (typeof payload.message === 'string') patch.message = payload.message.trim().slice(0, 550);
    if (payload.appearance && typeof payload.appearance === 'object') patch.appearance = payload.appearance;
    setOverlayVisual(patch);
    return { updated: true };
  }
  if (action === 'desktop:restart' || action === 'desktop:shutdown') {
    permissions.assertActive();
    if (process.platform !== 'win32') throw new Error('Este recurso requer Windows.');
    const restart = action === 'desktop:restart';
    if (!await confirm(restart ? 'Reiniciar o computador?' : 'Desligar o computador?',
      'Salve o trabalho nos aplicativos antes de continuar.')) throw new Error('Ação cancelada.');
    permissions.assertActive();
    await new Promise((resolve, reject) => execFile('shutdown.exe', [restart ? '/r' : '/s', '/t', '0'],
      { windowsHide: true }, err => err ? reject(err) : resolve()));
    return { requested: true };
  }
  if (action === 'vision:sources' || action === 'vision:capture') return screenVision(action, payload);
  if (action === 'routine:voice') {
    if (typeof tasks.fireTrigger === 'function') return tasks.fireTrigger({ type: 'voice', value: payload.value });
    await tasks.invoke('routine:trigger', { type: 'voice', value: payload.value });
    return false;
  }
  if (action.startsWith('system:')) return callSystem(action.slice(7), payload);
  if (action.startsWith('projects:') && projectActions.has(action.slice(9))) {
    if (['projects:run', 'projects:write', 'projects:restore', 'projects:open'].includes(action)) permissions.assertActive();
    return projects.invoke(action, payload);
  }
  if (action.startsWith('extensions:')) return extensions.invoke(action, payload);
  if (taskActions.has(action)) {
    if (action === 'tasks:stop') {
      await emergency();
      return tasks.invoke('tasks:list');
    }
    const result = await tasks.invoke(action, payload);
    if (action === 'tasks:unstop') permissions.rearm();
    return result;
  }
  if (aiActions.has(action)) {
    const identity = action === 'ai:credential' && coachSnapshot.status !== 'idle' ? ai.describeCoach().identity : null;
    const result = await ai.invoke(action, payload);
    if (identity && identity !== ai.describeCoach().identity) coach?.stop('As credenciais da IA mudaram.');
    return result;
  }
  if (action === 'voice:list') return readVoiceChoices();
  if (action === 'voice:listen' && !settings.get().voiceEnabled) throw new Error('Ative o microfone em Configurações → Voz.');
  if (voiceActions.has(action)) return voice.invoke(action, payload);
  throw new Error('Ação indisponível.');
}

function bindIpc() {
  ipcMain.handle('astras:invoke', (event, action, payload = {}) => {
    if (event.senderFrame !== event.sender.mainFrame) throw new Error('Origem não autorizada.');
    if (event.sender === overlay?.webContents) {
      if (action === 'overlay:position' && Number.isFinite(payload?.x) && Number.isFinite(payload?.y)) {
        const [width, height] = overlay.getSize();
        const point = { x: Math.round(payload.x), y: Math.round(payload.y) };
        if (Math.abs(point.x) > 100_000 || Math.abs(point.y) > 100_000) throw new Error('Posição fora da área de trabalho.');
        const { workArea: area } = screen.getDisplayNearestPoint({ x: point.x + Math.floor(width / 2),
          y: point.y + Math.floor(height / 2) });
        const { x, y } = clampPosition(area, { width, height }, point);
        overlay.setPosition(x, y);
        return { moved: true, bounds: overlay.getBounds() };
      }
      if (action === 'overlay:renderStatus' && overlayRenderModes.has(payload?.mode) && overlayRenderReasons.has(payload?.reason)) {
        overlayRenderStatus = { mode: payload.mode, reason: payload.reason };
        return { recorded: true };
      }
      if (action === 'overlay:interact') return interactWithMascot(payload?.kind);
      throw new Error('Ação indisponível no mascote.');
    }
    if (event.sender !== dashboard?.webContents || typeof action !== 'string'
      || !payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Origem ou ação inválida.');
    return dispatch(action, payload);
  });
}

function startup() {
  const dataDir = app.getPath('userData');
  settings = createSettings(dataDir, { showDesktopMascot: process.platform === 'win32' });
  voiceLibrary = createVoiceLibrary({ dataDir });
  permissions = createPermissions({
    dataDir,
    protectedPaths: process.platform === 'win32'
      ? [process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)']] : ['/etc', '/var', '/usr'],
    onUpdate: state => emit(dashboard, 'permissions:update', state),
  });
  filespace = createFilespace({ dataDir, getScope: permissions.getScope, assertActive: permissions.assertActive, confirm, shell });
  inventory = createInventory({ dataDir, getScope: permissions.getScope, assertActive: permissions.assertActive,
    getSignal: permissions.signal, confirm });
  latestVisual.appearance = settings.get().mascot || {};
  latestVisual.behavior = latestVisual.appearance.behavior || 'roam';
  function dashboardMicrophone(contents, permission, details) {
    return permission === 'media' && contents === dashboard?.webContents && details.isMainFrame
      && details.requestingUrl === appOrigin + '/index.html' && settings.get().voiceEnabled;
  }
  function studioCapture(contents, permission, details) {
    return permission === 'display-capture' && contents === dashboard?.webContents && details.isMainFrame
      && details.requestingUrl === appOrigin + '/index.html' && studio?.hasGrant();
  }
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(Boolean(studioCapture(contents, permission, details) ||
      (dashboardMicrophone(contents, permission, details) && details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'audio')));
  });
  session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) =>
    Boolean(studioCapture(contents, permission, details) || (dashboardMicrophone(contents, permission, details) && details.mediaType === 'audio')));
  system = createSystem({ shell, dataDir });
  runCommand = createCommands({
    invoke: callSystem,
    downloadPython: createPythonDownload({ downloads: app.getPath("downloads"), confirm, permissions, shell }),
    async openFolder(name) {
      permissions.assertActive();
      const reason = await shell.openPath(app.getPath(name));
      if (reason) throw new Error(reason);
    },
  });
  ai = createAI({ dataDir, safeStorage, getSettings: () => {
    const value = settings.get();
    return { ...value, voiceAgreement: effectiveVoiceAgreement(value.voice) };
  } });
  studio = createStudio({ dataDir, dialog, shell, safeStorage, settings, voiceLibrary, ai, permissions, confirm,
    packaged: app.isPackaged || __dirname.includes('app.asar'), sources: () => screenVision('vision:sources', {}),
    send: (event, payload) => emit(dashboard, event, payload) });
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    try {
      const grant = studio.takeGrant();
      if (!grant || request.frame !== dashboard.webContents.mainFrame) return callback({});
      const sources = await desktopCapturer.getSources({ types: ['window','screen'], thumbnailSize: { width: 0, height: 0 } });
      const source = sources.find(item => item.id === grant.id && item.name === grant.name);
      permissions.assertActive();
      if (!source || !settings.get().screenCapture) return callback({});
      callback(grant.audio ? { video: source, audio: 'loopback' } : { video: source });
    } catch { callback({}); }
  });
  setupCoachNotifications();
  coach = createCoach({ capture: captureCoach, prepare: prepareCoach,
    analyze: (session, { dataUrl, signal }) => ai.coach({
      goal: session.goal, dataUrl, providerId: session.providerId, model: session.model,
      identity: session.providerIdentity, signal,
    }),
    notify: tip => showCoachNotification(tip.text),
    onUpdate: publishCoach, assertActive: permissions.assertActive,
  });
  coachSnapshot = coach.invoke('coach:status');
  coachReminders = createCoachReminders({ dataDir, deliver: addCoachMessage, onUpdate: publishCoach,
    canDeliver: () => !permissions.snapshot().emergency });
  voice = createVoice({ dataDir, getPiperVoice: voiceLibrary.piperVoice, send(event, value) {
    emit(dashboard, event, value);
    if (event === 'voice:state' && allowedVisualStates.has(value)) setOverlayVisual({ state: value });
  } });
  projects = createProjects({ dataDir, shell, pickGranted: picked, confirm });
  tasks = createTasks({
    dataDir, runAction: runTaskAction, plan: ai.plan,
    authorize: permissions.authorize, listFolders: permissions.listFolders,
    onUpdate(snapshot, meta) {
      if (meta?.routinesChanged) syncShortcuts(snapshot);
      emit(dashboard, 'tasks:update', snapshot);
    },
  });
  extensions = createExtensions({
    dataDir, tasks, pickManifest: () => dispatch('desktop:pick', { kind: 'extension' }),
    confirm: ({ message, detail }) => confirm(message, detail),
  });
  Menu.setApplicationMenu(null);
  bindAssets();
  bindIpc();
  createDashboard();
  if (process.platform === 'win32' && !settings.get().voice?.voiceId?.startsWith('piper:')) readVoiceChoices().catch(() => {});
  const image = nativeImage.createFromPath(path.join(dist, 'icon.png')).resize({ width: 24 });
  if (!image.isEmpty()) {
    try {
      tray = new Tray(image);
      tray.setToolTip('A.S.T.R.A.S.');
      tray.on('click', () => setMode('full'));
      refreshTray();
    } catch (error) { console.error('Bandeja indisponível:', error.message); }
  }
  globalShortcut.register(openShortcut, () => setMode('full'));
  globalShortcut.register(voiceShortcut, () => emit(dashboard, 'desktop:voice-toggle'));
  globalShortcut.register(emergencyShortcut, () => emergency().catch(console.error));
  Promise.resolve(tasks.invoke('tasks:list')).then(syncShortcuts).catch(console.error);
  screen.on('display-removed', () => recoverOverlayPosition());
  screen.on('display-metrics-changed', () => recoverOverlayPosition());
  watchDesktop();
  if (process.platform === 'win32') {
    shortcutScan = setTimeout(() => system.invoke('shortcuts:list', {}).catch(() => {}), 2500);
    shortcutScan.unref();
  }
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (dashboard) setMode('full'); });
  app.whenReady().then(startup).catch(error => { console.error(error); app.exit(1); });
  app.on('activate', () => { if (dashboard) setMode('full'); });
  app.on('before-quit', () => {
    studio?.stop();
    quitting = true;
    clearInterval(pollTimer);
    clearTimeout(shortcutScan);
    clearTimeout(overlayHoldTimer);
    globalShortcut.unregisterAll();
    projects?.stopAll();
    ai?.dispose?.();
    coach?.dispose?.();
    coachReminders?.dispose?.();
    voice?.dispose?.();
    system?.dispose?.();
    tasks?.dispose?.();
    filespace?.dispose?.();
    inventory?.dispose?.();
  });
}
