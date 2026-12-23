const { mkdirSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
const path = require('node:path');

const defaults = {
  provider: 'ollama',
  model: '',
  localEndpoint: '',
  rememberHistory: false,
  autoModel: false,
  screenCapture: false,
  excludedApps: [],
  launchAtLogin: false,
  voiceEnabled: true,
  wakeEnabled: false,
  wakeWord: 'Astras',
  setupComplete: false,
  mode: 'full',
  overlay: { enabled: false, alwaysOnTop: true, clickThrough: false, autoHideGaming: true, compatibleWindow: false },
};

const booleanKeys = new Set(Object.entries(defaults)
  .filter(([, value]) => typeof value === 'boolean').map(([key]) => key));
const protectedKeys = new Set(['mode', 'overlay', 'desktopMascotVersion', 'voiceRecognitionVersion', '__proto__', 'constructor', 'prototype']);

function validSettings(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('Configuração inválida.');
  }
  const encoded = JSON.stringify(patch);
  if (encoded.length > 256_000) throw new Error('Configurações acima do limite.');
  const parsed = JSON.parse(encoded);
  for (const [key, value] of Object.entries(parsed)) {
    if (protectedKeys.has(key) || /password|credential|apikey|api.?key|secret/i.test(key)) delete parsed[key];
    else if (booleanKeys.has(key) && typeof value !== 'boolean') delete parsed[key];
  }
  if ('excludedApps' in parsed && (!Array.isArray(parsed.excludedApps)
    || !parsed.excludedApps.every(name => typeof name === 'string' && name.length <= 100))) {
    throw new Error('A lista de exclusão precisa conter nomes de aplicativos.');
  }
  return parsed;
}

function createSettings(dataDir, { showDesktopMascot = false } = {}) {
  mkdirSync(dataDir, { recursive: true });
  const filename = path.join(dataDir, 'settings.json');
  let current;
  try {
    const stored = JSON.parse(readFileSync(filename, 'utf8'));
    current = { ...defaults, ...stored, overlay: { ...defaults.overlay, ...stored.overlay } };
    if (showDesktopMascot && !stored.desktopMascotVersion && !stored.mascot?.behavior
      && current.overlay.alwaysOnTop && !current.overlay.clickThrough && current.overlay.autoHideGaming) {
      current.overlay.enabled = true;
    }
  } catch {
    current = structuredClone(defaults);
    current.overlay.enabled = showDesktopMascot;
  }
  current.desktopMascotVersion = showDesktopMascot ? 1 : current.desktopMascotVersion;
  if (showDesktopMascot && current.voiceRecognitionVersion !== 1) {
    current.voiceEnabled = true;
    current.voiceRecognitionVersion = 1;
  }
  return {
    get: () => structuredClone(current),
    update(patch, native = false) {
      const next = { ...current, ...(native ? patch : validSettings(patch)) };
      const temp = filename + '.new';
      writeFileSync(temp, JSON.stringify(next, null, 2), { mode: 0o600, flags: 'w' });
      renameSync(temp, filename);
      current = next;
      return structuredClone(current);
    },
  };
}

module.exports = { createSettings };
