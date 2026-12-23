const webApps = {
  whatsapp: 'https://web.whatsapp.com/', instagram: 'https://www.instagram.com/',
  tiktok: 'https://www.tiktok.com/', telegram: 'https://web.telegram.org/',
  discord: 'https://discord.com/app', spotify: 'https://open.spotify.com/',
  youtube: 'https://www.youtube.com/', gmail: 'https://mail.google.com/',
  outlook: 'https://outlook.live.com/mail/', github: 'https://github.com/',
};
const events = new EventTarget();
let memory = {};
try { memory = JSON.parse(localStorage.getItem('astras.preview.settings') || '{}'); }
catch { /* The interface also works when browser storage is unavailable. */ }

const web = {
  isDesktop: false,
  async invoke(action, payload = {}) {
    switch (action) {
      case 'desktop:info': return { platform: 'web', native: false };
      case 'settings:get': return structuredClone(memory);
      case 'settings:set':
        memory = { ...memory, ...payload };
        try { localStorage.setItem('astras.preview.settings', JSON.stringify(memory)); }
        catch { /* Keep settings in memory for this session. */ }
        events.dispatchEvent(new CustomEvent('settings:update', { detail: memory }));
        return structuredClone(memory);
      case 'desktop:link':
        if (!Object.hasOwn(webApps, payload.id)) throw new Error('Serviço indisponível.');
        window.open(webApps[payload.id], '_blank', 'noopener,noreferrer');
        return { opened: true };
      default:
        throw new Error('Abra o aplicativo de desktop para usar este recurso.');
    }
  },
  on(event, handler) {
    const listener = ({ detail }) => handler(detail);
    events.addEventListener(event, listener);
    return () => events.removeEventListener(event, listener);
  },
};

export const api = window.astras ?? web;
