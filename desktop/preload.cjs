const { contextBridge, ipcRenderer } = require('electron');

const events = new Set([
  'studio:progress', 'studio:stop', 'studio:error',
  'settings:update', 'tasks:update', 'permissions:update', 'coach:update', 'desktop:navigate',
  'voice:transcript', 'voice:state', 'voice:error',
  'desktop:mode-changed', 'desktop:voice-toggle', 'desktop:mascot-listen', 'desktop:mascot-stop', 'overlay:state', 'overlay:cursor',
]);

contextBridge.exposeInMainWorld('astras', {
  isDesktop: true,
  invoke(action, payload) {
    if (typeof action !== 'string' || !/^[a-zA-Z:]+$/.test(action)) {
      return Promise.reject(new Error('Ação inválida.'));
    }
    return ipcRenderer.invoke('astras:invoke', action, payload);
  },
  on(event, callback) {
    if (!events.has(event) || typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on(event, listener);
    return () => ipcRenderer.removeListener(event, listener);
  },
});
