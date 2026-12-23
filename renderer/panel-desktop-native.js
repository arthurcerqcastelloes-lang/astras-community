import { button, date, empty, esc, section } from './panels.js'

const sources = {
  desktop: 'Área de trabalho',
  'public-desktop': 'Área de trabalho pública',
  'start-menu': 'Menu Iniciar',
  'common-start-menu': 'Menu Iniciar de todos os usuários',
}

const operations = [
  ['focus', 'Trazer à frente'],
  ['minimize', 'Minimizar'],
  ['maximize', 'Maximizar'],
  ['restore', 'Restaurar'],
]

const windowStates = { normal: 'Normal', minimized: 'Minimizada', maximized: 'Maximizada' }

function normalize(value) {
  return String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR')
}

function resultCount(count, singular, plural) {
  return `${count.toLocaleString('pt-BR')} ${count === 1 ? singular : plural}`
}

function refreshButton(target) {
  return button('Atualizar', { icon: 'refresh', attrs: `data-native-refresh="${target}"` })
}

export function desktopNativeSections() {
  const sourceOptions = Object.entries(sources).map(([id, name]) => `<option value="${id}">${name}</option>`).join('')
  return [
    section('Atalhos do Windows', `<div class="panels-form-inline">
      <label class="panels-field panels-grow">Pesquisar atalhos<input type="search" data-shortcuts-search placeholder="Nome do aplicativo ou atalho"></label>
      <label class="panels-field">Origem<select data-shortcuts-source><option value="">Todas as origens</option>${sourceOptions}</select></label>
    </div>
    <p class="panels-note panels-details" data-shortcuts-count role="status"></p>
    <div class="panels-desktop-results" role="region" aria-label="Atalhos encontrados" tabindex="0" data-shortcuts-list><p class="panels-note">Lendo atalhos…</p></div>`, {
      icon: 'external',
      description: 'O A.S.T.R.A.S. lê os atalhos da área de trabalho e do Menu Iniciar ao abrir esta página.',
      tools: refreshButton('shortcuts'),
    }),
    section('Janelas abertas', `<label class="panels-field">Pesquisar janelas<input type="search" data-windows-search placeholder="Título ou aplicativo"></label>
      <p class="panels-note panels-details" data-windows-count role="status"></p>
      <div class="panels-desktop-results" role="region" aria-label="Janelas disponíveis" tabindex="0" data-windows-list><p class="panels-note">Lendo janelas…</p></div>`, {
      icon: 'monitor',
      description: 'Controle janelas individualmente pelo título ou aplicativo.',
      tools: refreshButton('windows'),
    }),
  ].join('')
}

function mountShortcuts(ctx) {
  const search = ctx.one('[data-shortcuts-search]')
  const source = ctx.one('[data-shortcuts-source]')
  const summary = ctx.one('[data-shortcuts-count]')
  const list = ctx.one('[data-shortcuts-list]')
  const refresh = ctx.one('[data-native-refresh="shortcuts"]')
  let supported = false
  let loading = true
  let shortcuts = []
  let scannedAt
  let error

  function render() {
    if (!ctx.active) return
    search.disabled = source.disabled = !supported
    summary.textContent = ''
    if (loading) {
      list.innerHTML = '<p class="panels-note">Lendo atalhos…</p>'
      return
    }
    if (error || !supported) {
      list.innerHTML = empty('Atalhos indisponíveis', error || 'A leitura de atalhos está disponível no aplicativo para Windows.', 'external')
      return
    }
    const query = normalize(search.value.trim())
    const matching = shortcuts.filter((shortcut) => {
      if (source.value && shortcut.source !== source.value) return false
      return [shortcut.name, shortcut.target].some((field) => normalize(field).includes(query))
    })
    summary.textContent = [resultCount(matching.length, 'atalho', 'atalhos'), scannedAt ? `Leitura em ${date(scannedAt)}` : ''].filter(Boolean).join(' · ')
    list.innerHTML = matching.length ? matching.map((shortcut) => {
      const location = sources[shortcut.source] || shortcut.source
      return `<div class="panels-row panels-desktop-row">
        <div><strong>${esc(shortcut.name)}</strong><small>${esc(location)}${shortcut.target ? ` · ${esc(shortcut.target)}` : ''}</small></div>
        ${button('Abrir atalho', { icon: 'external', attrs: `data-shortcut-id="${esc(shortcut.id)}" aria-label="Abrir atalho ${esc(shortcut.name)}"` })}
      </div>`
    }).join('') : empty('Nenhum atalho encontrado', 'Experimente outro nome ou escolha outra origem.', 'search')
  }

  async function load(force = false) {
    loading = true
    refresh.disabled = true
    list.setAttribute('aria-busy', 'true')
    render()
    try {
      const result = await ctx.system('shortcuts:list', { refresh: force })
      supported = result?.supported === true
      shortcuts = Array.isArray(result?.shortcuts) ? result.shortcuts : []
      scannedAt = result?.scannedAt
      error = undefined
    } catch (exception) {
      supported = false
      error = exception?.message || 'Não foi possível ler os atalhos do Windows.'
    } finally {
      loading = false
      refresh.disabled = false
      list.removeAttribute('aria-busy')
      render()
    }
  }

  search.addEventListener('input', render)
  source.addEventListener('change', render)
  refresh.addEventListener('click', () => void load(true))
  list.addEventListener('click', (event) => {
    const control = event.target.closest('[data-shortcut-id]')
    const shortcut = shortcuts.find(({ id }) => id === control?.dataset.shortcutId)
    if (shortcut) void ctx.perform(control, () => ctx.system('shortcuts:open', { id: shortcut.id }))
  })
  void load()
}

function mountWindows(ctx) {
  const search = ctx.one('[data-windows-search]')
  const summary = ctx.one('[data-windows-count]')
  const list = ctx.one('[data-windows-list]')
  const refresh = ctx.one('[data-native-refresh="windows"]')
  let supported = false
  let loading = true
  let windows = []
  let error

  function render() {
    if (!ctx.active) return
    search.disabled = !supported
    summary.textContent = ''
    if (loading) {
      list.innerHTML = '<p class="panels-note">Lendo janelas…</p>'
      return
    }
    if (error || !supported) {
      list.innerHTML = empty('Controle de janelas indisponível', error || 'Os controles de janela estão disponíveis no aplicativo para Windows.', 'monitor')
      return
    }
    const query = normalize(search.value.trim())
    const matching = windows.filter(({ title, app }) => [title, app].some((field) => normalize(field).includes(query)))
    summary.textContent = resultCount(matching.length, 'janela', 'janelas')
    list.innerHTML = matching.length ? matching.map((entry) => {
      const details = [entry.app, windowStates[entry.status]].filter(Boolean).join(' · ')
      const controls = operations.map(([operation, label]) => button(label, {
        style: operation === 'focus' ? '' : 'ghost',
        attrs: `data-window-id="${esc(entry.id)}" data-window-operation="${operation}" aria-label="${label} a janela ${esc(entry.title)}"`,
      })).join('')
      return `<div class="panels-row panels-desktop-row"><div><strong>${esc(entry.title)}</strong>${details ? `<small>${esc(details)}</small>` : ''}</div><div class="panels-actions">${controls}</div></div>`
    }).join('') : empty('Nenhuma janela encontrada', 'Abra um aplicativo ou experimente outro termo de busca.', 'monitor')
  }

  async function load() {
    if (refresh.disabled) return
    loading = true
    refresh.disabled = true
    list.setAttribute('aria-busy', 'true')
    render()
    try {
      const result = await ctx.system('windows:list')
      supported = result?.supported === true
      windows = Array.isArray(result?.windows) ? result.windows : []
      error = undefined
    } catch (exception) {
      supported = false
      error = exception?.message || 'Não foi possível listar as janelas do Windows.'
    } finally {
      loading = false
      refresh.disabled = false
      list.removeAttribute('aria-busy')
      render()
    }
  }

  search.addEventListener('input', render)
  refresh.addEventListener('click', () => void load())
  list.addEventListener('click', (event) => {
    const control = event.target.closest('[data-window-id]')
    const entry = windows.find(({ id }) => id === control?.dataset.windowId)
    if (!entry) return
    void ctx.perform(control, async () => {
      await ctx.system('windows:control', { id: entry.id, operation: control.dataset.windowOperation })
      if (ctx.active) await load()
    })
  })
  void load()
}

export function mountDesktopNative(ctx) {
  mountShortcuts(ctx)
  mountWindows(ctx)
}
