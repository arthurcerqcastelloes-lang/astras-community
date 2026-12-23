export const themePresets = {
  astras: {
    name: 'Astras', bg: '#080e19', surface: '#101a2b', raised: '#17253d', menu: '#0b1322', button: '#17263e',
    primary: '#75beff', secondary: '#8194ff', icon: '#a8bddb', text: '#eff5ff', muted: '#97abc8',
    border: '#516b92', mascotColor: '#e9e4db', light: '#68b5ff', opacity: 96, blur: 18, radius: 18,
    size: 100, font: 'Sistema', background: 'gradiente', animations: true, sounds: false,
  },
  dark: {
    name: 'Escuro', bg: '#131318', surface: '#1b1b23', raised: '#25252f', menu: '#17171e', button: '#262635',
    primary: '#b5aeff', secondary: '#cca9ed', icon: '#b8b6ce', text: '#f6f3ff', muted: '#aaa7bc',
    border: '#626078', mascotColor: '#e9e4db', light: '#b5aeff', opacity: 97, blur: 16, radius: 14,
    size: 100, font: 'Sistema', background: 'sólido', animations: true, sounds: false,
  },
  light: {
    name: 'Claro', bg: '#e7edf7', surface: '#f8faff', raised: '#e8effa', menu: '#f0f4fc', button: '#e3ecfa',
    primary: '#1751a1', secondary: '#4b4ab6', icon: '#3a5173', text: '#17263e', muted: '#4e6485',
    border: '#768bab', mascotColor: '#e9e4db', light: '#6198f8', opacity: 96, blur: 14, radius: 18,
    size: 100, font: 'Sistema', background: 'gradiente', animations: true, sounds: false,
  },
  amoled: {
    name: 'AMOLED', bg: '#000000', surface: '#090b10', raised: '#11151e', menu: '#050609', button: '#11151e',
    primary: '#80d7db', secondary: '#8aabff', icon: '#a0b6cb', text: '#f4fbff', muted: '#a1b2c6',
    border: '#3b4a61', mascotColor: '#e9e4db', light: '#7bccd9', opacity: 100, blur: 0, radius: 12,
    size: 100, font: 'Sistema', background: 'sólido', animations: true, sounds: false,
  },
  future: {
    name: 'Futurista', bg: '#091119', surface: '#101d25', raised: '#1c3038', menu: '#0c1820', button: '#1a2b35',
    primary: '#6ee7d4', secondary: '#fa9ed1', icon: '#9fc8cf', text: '#eafdf9', muted: '#9abfc4',
    border: '#486e75', mascotColor: '#e9e4db', light: '#6ee7d4', opacity: 92, blur: 25, radius: 21,
    size: 100, font: 'Sistema', background: 'gradiente', animations: true, sounds: false,
  },
};

export const defaultMascot = {
  armor: '#e9e4db', accent: '#2947a8', eyes: '#8fe5ff', emblem: '#8fe5ff', light: '#68b5ff',
  glow: 1.1, reflection: 1, scale: 1, speed: 1, particles: true, spontaneous: true, fps: 30, quality: 'balanced',
  behavior: 'roam',
};

export const defaultVoice = {
  voiceId: '', microphoneId: '', outputId: '', wakeWord: 'Astras', locale: 'pt-BR',
  rate: 1, pitch: 1, volume: 0.85, continuous: false, requireWakeWord: true, autoSpeak: false,
  allowNetworkRecognition: false,
  agreement: 'auto',
};

export const defaultPersonality = {
  profile: 'objective', humor: 15, formality: 45, spontaneity: 15, responseLength: 'medium',
  description: '', frequency: 'normal',
};

export const defaults = {
  theme: { ...themePresets.astras },
  mascot: { ...defaultMascot },
  voice: { ...defaultVoice },
  personality: { ...defaultPersonality },
  provider: 'ollama',
  model: '',
  localEndpoint: 'http://127.0.0.1:11434',
  userName: '',
  rememberHistory: false,
  autoModel: false,
  projectContext: '',
  setupComplete: false,
  voiceEnabled: false,
  launchAtLogin: false,
  overlay: { enabled: false, alwaysOnTop: true, clickThrough: false, autoHideGaming: true },
};

const themeNumberRanges = { opacity: [60, 100], blur: [0, 42], radius: [0, 28], size: [86, 118] };
const fontFamilies = {
  Sistema: 'Inter, "Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif',
  Humanista: '"Trebuchet MS", "Segoe UI", sans-serif',
  Editorial: 'Georgia, serif',
  Monoespaçada: '"Cascadia Code", "Consolas", monospace',
};
const allowedBackgrounds = ['gradiente', 'sólido', 'xadrez'];

export function cleanTheme(value) {
  const source = value && typeof value === 'object' ? value : {};
  const theme = { ...themePresets.astras };
  for (const [key, fallback] of Object.entries(theme)) {
    if (typeof fallback === 'string' && fallback.startsWith('#')) {
      if (/^#[\da-f]{6}$/i.test(source[key])) theme[key] = source[key];
    } else if (key in themeNumberRanges) {
      const [min, max] = themeNumberRanges[key];
      const requested = Number(source[key]);
      if (Number.isFinite(requested)) theme[key] = Math.round(Math.min(max, Math.max(min, requested)));
    } else if (typeof fallback === 'boolean') {
      if (typeof source[key] === 'boolean') theme[key] = source[key];
    }
  }
  theme.name = typeof source.name === 'string' ? source.name.trim().slice(0, 42) || theme.name : theme.name;
  if (Object.hasOwn(fontFamilies, source.font)) theme.font = source.font;
  if (allowedBackgrounds.includes(source.background)) theme.background = source.background;
  return theme;
}

export function normalizeSettings(data) {
  const safeData = data && typeof data === 'object' ? data : {};
  return {
    ...defaults,
    ...safeData,
    theme: cleanTheme(safeData.theme),
    mascot: { ...defaultMascot, ...safeData.mascot, ...(safeData.mascot?.behavior === 'wander' && { behavior: 'roam' }) },
    voice: { ...defaultVoice, ...safeData.voice },
    personality: typeof safeData.personality === 'string'
      ? { ...defaultPersonality, profile: safeData.personality }
      : { ...defaultPersonality, ...safeData.personality },
    overlay: { ...defaults.overlay, ...safeData.overlay },
  };
}

export function applyTheme(theme) {
  const root = document.documentElement;
  const colors = {
    bg: 'bg', surface: 'surface', raised: 'surface-raised', menu: 'menu', button: 'button',
    primary: 'accent', secondary: 'accent-secondary', icon: 'icon', text: 'text', muted: 'muted',
  };
  for (const [key, cssName] of Object.entries(colors)) {
    root.style.setProperty(`--${cssName}`, theme[key]);
  }
  root.style.setProperty('--border', `color-mix(in srgb, ${theme.border} 43%, transparent)`);
  root.style.setProperty('--surface-alpha', `color-mix(in srgb, var(--surface) ${theme.opacity}%, transparent)`);
  root.style.setProperty('--radius', `${theme.radius}px`);
  root.style.setProperty('--density', theme.size / 100);
  root.style.setProperty('--blur', `${theme.blur}px`);
  root.style.setProperty('--font', fontFamilies[theme.font]);
  root.dataset.background = theme.background;
  root.dataset.motion = theme.animations ? 'on' : 'off';
  root.style.colorScheme = parseInt(theme.bg.slice(1, 3), 16) > 128 ? 'light' : 'dark';
}
