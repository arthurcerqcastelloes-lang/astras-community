import { api } from './bridge.js'
import { mountGames, mountSystem, mountDesktop } from './panel-system.js'
import { mountActivity, mountAutomations } from './panel-tasks.js'
import { mountProjects, mountVision, mountExtensions } from './panel-tools.js'
import { mountFilespace } from './panel-files.js'
import './panels.css'

const panels = {
  games: ['Biblioteca gamer', 'Abra seus jogos, marque favoritos e acompanhe suas sessões.', mountGames],
  system: ['Desempenho', 'Monitore o hardware e ajuste o perfil de energia do computador.', mountSystem],
  filespace: ['Arquivos e armazenamento', 'Explore pastas autorizadas, revise alterações e analise o espaço ocupado.', mountFilespace],
  desktop: ['Área de trabalho', 'Personalize o Windows e acesse aplicativos, serviços e pastas.', mountDesktop],
  automations: ['Automações', 'Monte rotinas e escolha como ativá-las.', mountAutomations],
  activity: ['Central de atividades', 'Acompanhe tarefas e decida quais ações podem prosseguir.', mountActivity],
  projects: ['Projetos', 'Edite arquivos de uma pasta autorizada e execute tarefas de desenvolvimento.', mountProjects],
  vision: ['Visão computacional', 'Selecione uma janela ou monitor para capturar uma imagem.', mountVision],
  extensions: ['Extensões', 'Compartilhe e instale pacotes declarativos de rotinas.', mountExtensions],
}

const icons = {
  plus: '<path d="M12 5v14m-7-7h14"/>',
  refresh: '<path d="M20 7v5h-5m4 0a7 7 0 1 0-1.65 5"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.3-5.6-3-5.6 3 1.1-6.3L3 9.6l6.2-.9z"/>',
  game: '<path d="M8 8h8a5 5 0 0 1 4.8 4l.8 4a2.3 2.3 0 0 1-3.8 2.1L15 16H9l-2.8 2.1A2.3 2.3 0 0 1 2.4 16l.8-4A5 5 0 0 1 8 8Z"/><path d="M7 11v4m-2-2h4m6-1h.01m3 2h.01"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  trash: '<path d="M4 7h16m-14 0 1 13h10l1-13M9 7V4h6v3m-5 4v5m4-5v5"/>',
  run: '<path d="m8 5 12 7-12 7z"/>',
  chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4m6-4v4m-6 12v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4"/>',
  bolt: '<path d="m13 2-8 12h6l-1 8 9-12h-6z"/>',
  monitor: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v4m-4 0h8"/>',
  picture: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m3 17 5-5 3 3 4-6 6 7M8 8h.01"/>',
  volume: '<path d="M4 10v4h4l5 4V6l-5 4H4Zm12-1c1 1 1 5 0 6m2-8c3 3 3 7 0 10"/>',
  archive: '<rect x="4" y="5" width="16" height="4" rx="1"/><path d="M6 9v11h12V9m-8 4h4"/>',
  terminal: '<path d="m5 7 5 5-5 5m8 0h6"/>',
  shield: '<path d="M12 3 4 6v6c0 4 3 7 8 9 5-2 8-5 8-9V6Z"/><path d="m9 12 2 2 4-4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/>',
  external: '<path d="M13 4h7v7m0-7-9 9m7 0v7H4V6h7"/>',
  save: '<path d="M5 4h12l3 3v13H4V4h1Zm3 0v5h8V4M8 20v-7h8v7"/>',
}

export function glyph(name) {
  return icons[name] ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" width="18" height="18" aria-hidden="true">${icons[name]}</svg>` : ''
}

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character])
}

export function button(label, { icon, attrs = '', style = '', type = 'button' } = {}) {
  return `<button type="${type}" class="button ${style}" ${attrs}>${glyph(icon)}<span>${esc(label)}</span></button>`
}

export function empty(title, description, icon = 'archive') {
  return `<div class="panels-empty"><div class="panels-symbol">${glyph(icon)}</div><strong>${esc(title)}</strong><p>${esc(description)}</p></div>`
}

export function section(title, content, { description = '', icon = '', tools = '' } = {}) {
  return `<section class="panels-card"><header class="panels-card-head"><div>${icon ? `<span class="panels-symbol">${glyph(icon)}</span>` : ''}<div><h2>${esc(title)}</h2>${description ? `<p>${esc(description)}</p>` : ''}</div></div>${tools && `<div class="panels-actions">${tools}</div>`}</header>${content}</section>`
}

export function date(value) {
  const local = new Date(value)
  return value && Number.isFinite(+local) ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(local) : '—'
}

export function bytes(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let amount = Number(value)
  let index = 0
  while (amount >= 1024 && index < units.length - 1) {
    amount /= 1024
    index += 1
  }
  return `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: index > 0 ? 1 : 0 }).format(amount)} ${units[index]}`
}

export function mountPanel(root, route) {
  const panel = panels[route]
  if (!panel) return () => {}
  const [title, description, mount] = panel
  root.innerHTML = `<div class="panels-page"><header class="page-heading panels-heading"><div><h1>${esc(title)}</h1><p>${esc(description)}</p></div></header><div class="panels-feedback" role="status" aria-live="polite" hidden></div><div class="panels-content"></div></div>`
  const view = root.querySelector('.panels-content')
  const feedback = root.querySelector('.panels-feedback')
  const disposers = []
  let active = true
  const ctx = {
    view,
    get active() { return active },
    one: (selector, parent = view) => parent.querySelector(selector),
    all: (selector, parent = view) => [...parent.querySelectorAll(selector)],
    invoke: (name, payload) => api.invoke(name, payload),
    system: (name, payload) => api.invoke(`system:${name}`, payload),
    pick: (kind) => api.invoke('desktop:pick', { kind }),
    listen(name, handler) {
      const dispose = api.on(name, (payload) => {
        if (active) handler(payload)
      })
      if (typeof dispose === 'function') disposers.push(dispose)
    },
    cleanup(fn) { disposers.push(fn) },
    status(message = '', type = 'success') {
      if (!active) return
      feedback.textContent = message
      feedback.hidden = !message
      feedback.dataset.type = type
    },
    async perform(element, action, success = '') {
      if (!active || element?.dataset.busy) return
      if (element) {
        element.dataset.busy = 'true'
        element.setAttribute('aria-busy', 'true')
      }
      ctx.status()
      try {
        const result = await action()
        if (success) ctx.status(success)
        return result
      } catch (error) {
        ctx.status(error?.message || String(error), 'error')
        return undefined
      } finally {
        if (element) {
          delete element.dataset.busy
          element.removeAttribute('aria-busy')
        }
      }
    },
  }
  try {
    mount(ctx)
  } catch (error) {
    ctx.status(error?.message || String(error), 'error')
  }
  return () => {
    active = false
    for (const dispose of disposers) dispose()
  }
}
