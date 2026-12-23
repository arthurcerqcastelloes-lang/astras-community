const icons = {
  logo: '<path d="M12 2.5 21.5 8v8L12 21.5 2.5 16V8Z"/><path d="M7.5 15.5 12 7l4.5 8.5M9 13h6"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.3"/><rect x="14" y="3" width="7" height="7" rx="1.3"/><rect x="3" y="14" width="7" height="7" rx="1.3"/><rect x="14" y="14" width="7" height="7" rx="1.3"/>',
  chat: '<path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.5 9 9 0 0 1-3.8-.8l-5.5 1.5L4.6 15A8.5 8.5 0 1 1 21 11.5Z"/><path d="M8.3 11.5h7.4M8.3 15h4.1"/>',
  game: '<path d="M6.5 7h11a3.3 3.3 0 0 1 3.3 2.8l1 5.2a3 3 0 0 1-5 2.8L14 15h-4l-2.7 2.8a3 3 0 0 1-5-2.8l1-5.2A3.3 3.3 0 0 1 6.6 7Z"/><path d="M6 11.5h4M8 9.5v4m7.5-2h.01m2.5 1.5h.01"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 1.8v4.4m6-4.4v4.4M9 18v4.2m6-4.2v4.2M1.8 9h4.4m-4.4 6h4.4M18 9h4.2M18 15h4.2"/><rect x="9.5" y="9.5" width="5" height="5" rx=".7"/>',
  monitor: '<rect x="2.7" y="3.5" width="18.6" height="13" rx="2"/><path d="M12 16.5v4m-4 0h8"/>',
  bolt: '<path d="m13.5 2-9 12h6l-1 8 10-12h-6l1-8Z"/>',
  activity: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  robot: '<rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 3v4m-3 5h.01m5.99 0h.01M10 16h4M2 11v4m20-4v4"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18h1.5a1.5 1.5 0 0 0 1-2.6c-.8-.7-.3-2.4 1-2.4H18a3 3 0 0 0 3-3c0-5.5-4-10-9-10Z"/><path d="M7.5 13h.01M9 8.5h.01m4-.5h.01m4 2.4h.01"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="m19.5 10 2-1-2-3.5-1.9 1a8 8 0 0 0-2.6-1.5L14.8 3h-4l-.3 2a8 8 0 0 0-2.6 1.5l-1.9-1L4 9l2 1a8 8 0 0 0 0 3l-2 1 2 3.5 1.9-1a8 8 0 0 0 2.6 1.5l.3 2h4l.3-2a8 8 0 0 0 2.6-1.5l1.9 1 2-3.5-2-1a8 8 0 0 0 0-3Z"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  up: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  back: '<path d="M19 12H5m6-6-6 6 6 6"/>',
  external: '<path d="M13 5h6v6m0-6-8 8"/><path d="M11 6H6a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-5"/>',
  mic: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-3 0h6"/>',
  volume: '<path d="M3 9v6h4l5 4V5L7 9H3Zm12 0a4 4 0 0 1 0 6m2.3-8.3a7.5 7.5 0 0 1 0 10.6"/>',
  paperclip: '<path d="m20 10-8.3 8.5a4.5 4.5 0 0 1-6.4-6.4l8.6-8.7a3 3 0 0 1 4.2 4.2l-8.6 8.7a1.5 1.5 0 0 1-2.1-2.1l8-8"/>',
  spark: '<path d="M12 3c.9 5.1 3.9 8.1 9 9-5.1.9-8.1 3.9-9 9-.9-5.1-3.9-8.1-9-9 5.1-.9 8.1-3.9 9-9Z"/><path d="M20 2v4m-2-2h4M4 18v4m-2-2h4"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  more: '<path d="M5 12h.01m7 0h.01m7 0h.01" stroke-width="3"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  shield: '<path d="M12 22s7-3 7-9V6l-7-3-7 3v7c0 6 7 9 7 9Z"/><path d="m9 12 2 2 4-4"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  memory: '<rect x="2.8" y="6.5" width="18.4" height="11" rx="1.7"/><path d="M7 10v4m5-4v4m5-4v4m-11 3.5v2m4-2v2m4-2v2m4-2v2"/>',
  drive: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 16h.01m4 0h6M3 12h18"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>',
  code: '<path d="m8 6-6 6 6 6m8-12 6 6-6 6M14 4l-4 16"/>',
  eye: '<path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.3"/>',
  plug: '<path d="m9 3 0 5m6-5v5m-8 0h10v3a5 5 0 0 1-5 5 5 5 0 0 1-5-5V8Zm5 8v5"/>',
  history: '<path d="M3 12a9 9 0 1 1 2.7 6.4M3 5v7h7m2-5v5l4 2"/>',
  help: '<circle cx="12" cy="12" r="9.5"/><path d="M9.3 9a2.7 2.7 0 1 1 3.7 2.5c-.7.3-1 1-1 1.7m0 3.2h.01"/>',
  import: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  export: '<path d="M12 15V3m-5 5 5-5 5 5M4 16v4h16v-4"/>',
  reset: '<path d="M3 12a9 9 0 1 1 2.8 6.5M3 5v7h7"/>',
  file: '<path d="M6 3h8l4 4v14H6zM14 3v5h4M9 13h6m-6 4h6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5"/>',
  clock: '<circle cx="12" cy="12" r="9.5"/><path d="M12 7v5l3 2"/>',
  sliders: '<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="1.5" fill="currentColor"/><circle cx="15" cy="12" r="1.5" fill="currentColor"/><circle cx="10" cy="17" r="1.5" fill="currentColor"/>',
};

export function icon(name, size = 20) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${icons[name] || icons.spark}</svg>`;
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (symbol) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[symbol]);
}

export function displayDate() {
  const label = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
  return label.charAt(0).toLocaleUpperCase('pt-BR') + label.slice(1);
}

export function displayTime(value = Date.now()) {
  return new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

export function downloadJson(filename, data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: filename });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function makeToggle(name, title, value, description = '') {
  return `<label class="toggle-row"><span><strong>${escapeHtml(title)}</strong>${description ? `<small>${escapeHtml(description)}</small>` : ''}</span><input type="checkbox" name="${escapeHtml(name)}"${value ? ' checked' : ''}><i aria-hidden="true"></i></label>`;
}

export function makeRange(name, title, value, min, max, step = 1) {
  return `<label class="range-row"><span>${escapeHtml(title)} <output>${escapeHtml(value)}</output></span><input type="range" name="${escapeHtml(name)}" min="${min}" max="${max}" step="${step}" value="${escapeHtml(value)}"></label>`;
}

export function makeOptions(options, selected) {
  return options.map(([value, label]) => `<option value="${escapeHtml(value)}"${value === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('');
}

export function formValue(form, name) {
  return form.elements.namedItem(name)?.value ?? '';
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  return `${(bytes / 1024 ** 3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} GB`;
}
