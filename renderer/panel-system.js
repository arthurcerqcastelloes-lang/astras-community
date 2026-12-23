import { button, bytes, date, empty, esc, glyph, section } from './panels.js'
import { desktopNativeSections, mountDesktopNative } from './panel-desktop-native.js'

const launcherNames = {
  steam: 'Steam', epic: 'Epic Games', gog: 'GOG', ubisoft: 'Ubisoft Connect',
  'battle-net': 'Battle.net', ea: 'EA App', xbox: 'Xbox', manual: 'Adicionado manualmente',
}
const sourceStatus = { ready: 'Disponível', detected: 'Instalado', absent: 'Sem catálogo local', unsupported: 'Indisponível neste sistema' }
const desktopServices = [
  ['whatsapp', 'WhatsApp'], ['instagram', 'Instagram'], ['tiktok', 'TikTok'],
  ['telegram', 'Telegram'], ['discord', 'Discord'], ['spotify', 'Spotify'],
  ['youtube', 'YouTube'], ['gmail', 'Gmail'], ['outlook', 'Outlook'],
  ['github', 'GitHub'],
]

function gameCover(image) {
  if (typeof image !== 'string') return ''
  return /^data:image\/(?:webp|png|jpeg);base64,[a-z0-9+/=]+$/i.test(image) ? image : ''
}

function gameDuration(seconds) {
  const minutes = Math.floor((Number(seconds) || 0) / 60)
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

function renderGame(game) {
  return `<article class="panels-game">
    <div class="panels-cover"${game.image ? ` data-cover-id="${esc(game.id)}"` : ''}>${glyph('game')}</div>
    <div class="panels-game-body">
      <div class="panels-tags"><span class="panels-chip">${esc(launcherNames[game.launcher] || game.launcher)}</span>${game.running ? '<span class="panels-chip" data-status="running">Em execução</span>' : ''}</div>
      <h3>${esc(game.name)}</h3>
      <p class="panels-note">${gameDuration(game.playTimeSeconds)} de uso${game.lastPlayed ? ` · ${esc(date(game.lastPlayed))}` : ''}</p>
      <div class="panels-actions">
        ${button('Jogar', { icon: 'run', style: 'primary', attrs: `data-game-action="launch" data-game-id="${esc(game.id)}"` })}
        ${button(game.favorite ? 'Desfavoritar' : 'Favoritar', { icon: 'star', style: 'ghost', attrs: `data-game-action="favorite" data-game-id="${esc(game.id)}" aria-pressed="${Boolean(game.favorite)}"` })}
        ${game.launcher === 'manual' ? button('Remover', { icon: 'trash', style: 'ghost', attrs: `data-game-action="remove" data-game-id="${esc(game.id)}"` }) : ''}
      </div>
    </div>
  </article>`
}

export function mountGames(ctx) {
  ctx.view.innerHTML = [
    section('Jogos', `<div class="panels-form-inline">
      <label class="panels-field panels-grow"><span>Pesquisar na biblioteca</span><input type="search" data-game-query placeholder="Nome do jogo"></label>
      <label class="panels-check"><input type="checkbox" data-game-favorites> Favoritos</label>
    </div>
    <form class="panels-form panels-inline-form" data-game-form hidden>
      <div class="panels-form-inline">
        <label class="panels-grow">Nome do jogo<input name="name" required maxlength="120"></label>
        ${button('Escolher executável', { icon: 'folder', attrs: 'data-game-pick' })}
      </div>
      <p class="panels-note" data-game-file>Nenhum arquivo selecionado.</p>
      <div class="panels-actions">${button('Adicionar à biblioteca', { type: 'submit', style: 'primary' })}${button('Fechar', { style: 'ghost', attrs: 'data-game-toggle' })}</div>
    </form>
    <div class="panels-grid fit panels-game-list" data-game-list>${empty('Procurando jogos…', 'A busca usa os catálogos locais dos launchers.', 'game')}</div>`, {
      icon: 'game',
      tools: button('Atualizar', { icon: 'refresh', attrs: 'data-game-refresh' }) + button('Adicionar jogo', { icon: 'plus', style: 'primary', attrs: 'data-game-toggle' }),
    }),
    section('Launchers', '<div class="panels-tags" data-game-sources></div>', { icon: 'archive', description: 'Catálogos encontrados neste computador' }),
  ].join('')
  let state = { games: [], sources: [] }
  let chosen
  const form = ctx.one('[data-game-form]')
  const query = ctx.one('[data-game-query]')
  const onlyFavorites = ctx.one('[data-game-favorites]')
  const list = ctx.one('[data-game-list]')
  const sourceList = ctx.one('[data-game-sources]')
  let coverObserver
  const coverCache = new Map()
  ctx.cleanup(() => coverObserver?.disconnect())

  async function addCover(element) {
    const id = element.dataset.coverId
    try {
      if (!coverCache.has(id)) coverCache.set(id, ctx.system('games:cover', { id }))
      const result = await coverCache.get(id)
      const src = gameCover(typeof result === 'string' ? result : result?.dataUrl)
      if (!ctx.active || !element.isConnected || !src) return
      const image = document.createElement('img')
      image.alt = ''
      image.decoding = 'async'
      image.src = src
      image.addEventListener('error', () => image.remove(), { once: true })
      element.append(image)
    } catch {
      coverCache.delete(id)
    }
  }

  function render() {
    if (!ctx.active) return
    const search = query.value.trim().toLocaleLowerCase('pt-BR')
    const games = state.games
      .filter((game) => (!onlyFavorites.checked || game.favorite) && game.name.toLocaleLowerCase('pt-BR').includes(search))
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name))
    list.innerHTML = games.length ? games.map(renderGame).join('') : empty('Nenhum jogo encontrado', 'Atualize a biblioteca ou adicione um executável de jogo.', 'game')
    sourceList.innerHTML = state.sources.length
      ? state.sources.map(({ id, name, status }) => `<span class="panels-chip" data-status="${esc(status)}">${esc(name || launcherNames[id] || id)} · ${esc(sourceStatus[status] || status)}</span>`).join('')
      : '<p class="panels-note">A detecção de launchers usa os dados locais do Windows.</p>'
    coverObserver?.disconnect()
    if (typeof IntersectionObserver === 'function') {
      coverObserver = new IntersectionObserver((entries, observer) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          observer.unobserve(entry.target)
          void addCover(entry.target)
        }
      }, { rootMargin: '80px' })
      for (const element of list.querySelectorAll('[data-cover-id]')) coverObserver.observe(element)
    }
  }

  async function refresh(control) {
    const result = await ctx.perform(control, () => ctx.system('games:list', { refresh: Boolean(control) }))
    if (!ctx.active) return
    if (result) state = result
    render()
  }

  query.addEventListener('input', render)
  onlyFavorites.addEventListener('change', render)
  ctx.one('[data-game-refresh]').addEventListener('click', (event) => refresh(event.currentTarget))
  for (const control of ctx.all('[data-game-toggle]')) control.addEventListener('click', () => {
    form.hidden = !form.hidden
    if (!form.hidden) form.elements.name.focus()
  })
  ctx.one('[data-game-pick]').addEventListener('click', async (event) => {
    const path = await ctx.perform(event.currentTarget, () => ctx.pick('executable'))
    if (path) {
      chosen = path
      ctx.one('[data-game-file]').textContent = path
    }
  })
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (!chosen) {
      ctx.status('Selecione o executável do jogo.', 'error')
      return
    }
    const name = form.elements.name.value.trim()
    const result = await ctx.perform(form, async () => {
      await ctx.system('games:add', { name, executable: chosen })
      return true
    }, 'Jogo adicionado.')
    if (!result || !ctx.active) return
    chosen = undefined
    form.reset()
    form.hidden = true
    ctx.one('[data-game-file]').textContent = 'Nenhum arquivo selecionado.'
    await refresh()
  })
  list.addEventListener('click', async (event) => {
    const control = event.target.closest('[data-game-action]')
    if (!control) return
    const id = control.dataset.gameId
    const action = control.dataset.gameAction
    const selected = state.games.find((game) => game.id === id)
    const result = await ctx.perform(control, async () => {
      await ctx.system(`games:${action}`, action === 'favorite' ? { id, value: !selected?.favorite } : { id })
      return true
    })
    if (result) await refresh()
  })
  void refresh()
}

function numeric(value) {
  return value != null && Number.isFinite(Number(value)) ? Number(value) : null
}

function metric(label, value, unit, description, progress) {
  const current = numeric(progress)
  const sample = numeric(value)
  const displayValue = sample === null ? '—' : `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(sample)}${unit}`
  return `<article class="panels-metric"><h3>${esc(label)}</h3><strong>${esc(displayValue)}</strong>
    ${current === null ? '' : `<div class="panels-meter" role="meter" aria-label="${esc(label)}" aria-valuenow="${Math.round(current)}" aria-valuemin="0" aria-valuemax="100"><span style="width:${Math.max(0, Math.min(current, 100))}%"></span></div>`}
    <p class="panels-note">${esc(description)}</p>
  </article>`
}

function diagnosticsRows(data, format, fallback) {
  return Array.isArray(data) && data.length ? data.map(format).join('') : `<p class="panels-note">${esc(fallback)}</p>`
}

function objectSummary(entry, preferred) {
  if (typeof entry === 'string') return entry
  if (!entry || typeof entry !== 'object') return '—'
  const fields = preferred.filter((key) => entry[key] != null)
  return fields.length ? fields.map((key) => String(entry[key])).join(' · ') : Object.values(entry).filter((value) => ['number', 'string'].includes(typeof value)).join(' · ')
}

function renderDiagnostic(data) {
  const recommendations = diagnosticsRows(data.recommendations, (entry) => `<div class="panels-row"><div><strong>${esc(entry?.title || objectSummary(entry, ['message', 'description']))}</strong>${entry?.title && entry?.description ? `<small>${esc(entry.description)}</small>` : ''}</div></div>`, 'Nenhuma recomendação gerada para esta coleta.')
  const events = diagnosticsRows(data.events, (entry) => `<div class="panels-row"><div><strong>${esc(entry?.provider || entry?.source || entry?.level || 'Evento do sistema')}</strong><small>${esc(objectSummary(entry, ['time', 'timestamp', 'id', 'message']))}</small></div></div>`, 'Nenhum evento disponível.')
  const startups = diagnosticsRows(data.startups, (entry) => `<div class="panels-row"><div><strong>${esc(entry?.name || objectSummary(entry, ['caption', 'command']))}</strong>${entry?.name ? `<small>${esc(objectSummary(entry, ['command', 'location']))}</small>` : ''}</div></div>`, 'Nenhum item de inicialização disponível.')
  const processes = diagnosticsRows(data.processes, (entry) => `<tr><td>${esc(entry.name || entry.command || '—')}</td><td>${esc(entry.pid ?? '—')}</td><td>${esc(entry.memory != null ? bytes(entry.memory) : entry.memoryBytes != null ? bytes(entry.memoryBytes) : entry.memoryMB != null ? `${entry.memoryMB} MB` : '—')}</td></tr>`, '<tr><td colspan="3">Nenhum processo disponível.</td></tr>')
  return `<div class="panels-stack">
    <div>${recommendations}</div>
    <details><summary>Eventos do sistema</summary><div class="panels-details">${events}</div></details>
    <details><summary>Aplicativos de inicialização</summary><div class="panels-details">${startups}</div></details>
    <details><summary>Processos</summary><div class="panels-reader panels-details"><table class="panels-table"><thead><tr><th>Processo</th><th>PID</th><th>Memória</th></tr></thead><tbody>${processes.startsWith('<p') ? '<tr><td colspan="3">Nenhum processo disponível.</td></tr>' : processes}</tbody></table></div></details>
  </div>`
}

export function mountSystem(ctx) {
  ctx.view.innerHTML = [
    section('Monitor de hardware', `<div class="panels-grid" data-hardware>${empty('Coletando métricas…', 'A disponibilidade varia conforme o hardware e o driver.', 'chip')}</div><div data-storage></div>`, {
      icon: 'chip',
      tools: `<label class="panels-check"><input type="checkbox" data-live> Ao vivo</label>${button('Atualizar', { icon: 'refresh', attrs: 'data-monitor-refresh' })}`,
    }),
    section('Perfis de energia', `<div data-power-info><p class="panels-note">Buscando os planos disponíveis no Windows.</p></div>`, { icon: 'bolt' }),
    section('Diagnóstico', `<div data-diagnostics>${empty('Coleta sob demanda', 'Consulte eventos, processos, itens de inicialização e sugestões para o hardware.', 'search')}</div><div class="panels-details" data-network></div>`, {
      icon: 'shield',
      tools: button('Interfaces de rede', { icon: 'search', attrs: 'data-inspect-network' }) + button('Analisar computador', { icon: 'search', style: 'primary', attrs: 'data-analyze' }),
    }),
    section('Arquivos temporários', '<div data-temp-cleanup><p class="panels-note">Verifique arquivos antigos e escolha o que colocar em quarentena.</p></div>', { icon: 'archive', tools: button('Buscar temporários', { icon: 'search', attrs: 'data-temp-search' }) }),
    section('Comparação de medições', `<p class="panels-note">Registre duas amostras e compare CPU, GPU e RAM. Faça a mesma atividade nas duas medições para facilitar a comparação.</p><div data-compare class="panels-details"></div>`, {
      icon: 'clock', tools: button('Registrar medição', { icon: 'plus', attrs: 'data-record' }),
    }),
  ].join('')
  let telemetry
  let inflight = false
  let samples = []
  let interval
  const hardware = ctx.one('[data-hardware]')
  const storage = ctx.one('[data-storage]')
  const power = ctx.one('[data-power-info]')

  function showMetrics(result) {
    const { cpu = {}, memory = {}, gpu: gpus = [], disks = [] } = result
    const gpu = gpus[0]
    hardware.innerHTML = [
      metric('CPU', cpu.usage, '%', cpu.name || 'Processador', cpu.usage),
      metric('Memória RAM', memory.usage, '%', `${bytes(memory.used)} de ${bytes(memory.total)}`, memory.usage),
      metric('GPU', gpu?.usage, '%', gpu?.name || 'Sem métrica disponível', gpu?.usage),
      metric('Temperatura da GPU', gpu?.temperature, ' °C', gpu?.power != null ? `${gpu.power} W · Driver ${gpu.driver || '—'}` : `Driver ${gpu?.driver || '—'}`),
    ].join('')
    if (disks.length || gpu?.memoryTotal) {
      const expanded = storage.querySelector('details')?.open
      storage.innerHTML = `<details class="panels-details"${expanded ? ' open' : ''}><summary>Armazenamento e memória de vídeo</summary><div class="panels-grid panels-details">
        ${disks.map((disk) => metric(disk.name, disk.usage, '%', `${bytes(disk.free)} livres de ${bytes(disk.total)}`, disk.usage)).join('')}
        ${gpus.map((device) => {
          const percent = device.memoryTotal > 0 && device.memoryUsed != null ? device.memoryUsed / device.memoryTotal * 100 : null
          return metric(`VRAM · ${device.name}`, percent, '%', `${bytes(device.memoryUsed)} de ${bytes(device.memoryTotal)}`, percent)
        }).join('')}
      </div></details>`
    }
  }

  async function refresh(control) {
    if (inflight) return
    inflight = true
    const result = await ctx.perform(control, () => ctx.system('telemetry'))
    inflight = false
    if (!ctx.active) return
    if (!result) {
      if (!telemetry) hardware.innerHTML = empty('Métricas indisponíveis', 'Abra o aplicativo desktop para monitorar seu computador.', 'chip')
      return
    }
    telemetry = result
    showMetrics(result)
  }

  async function refreshPower() {
    try {
      const result = await ctx.system('power:list')
      if (!ctx.active) return
      power.innerHTML = result?.schemes?.length ? `<form class="panels-form-inline" data-power-form>
        <label class="panels-field panels-grow">Plano de energia<select name="id">${result.schemes.map((item) => `<option value="${esc(item.id)}"${item.active ? ' selected' : ''}>${esc(item.name)}${item.active ? ' · ativo' : ''}</option>`).join('')}</select></label>
        ${button('Aplicar', { icon: 'bolt', type: 'submit', style: 'primary' })}
        ${result.previous ? button('Restaurar anterior', { attrs: 'data-power-restore', style: 'ghost' }) : ''}
      </form>` : '<p class="panels-note">Nenhum plano de energia foi encontrado.</p>'
      power.querySelector('[data-power-form]')?.addEventListener('submit', async (event) => {
        event.preventDefault()
        const form = event.currentTarget
        await ctx.perform(form, async () => {
          await ctx.system('power:set', { id: form.elements.id.value })
          await refreshPower()
        })
      })
      power.querySelector('[data-power-restore]')?.addEventListener('click', (event) => ctx.perform(event.currentTarget, async () => {
        await ctx.system('power:restore')
        await refreshPower()
      }))
    } catch (error) {
      if (ctx.active) {
        power.innerHTML = '<p class="panels-note"></p>'
        power.firstElementChild.textContent = error?.message || 'Planos de energia indisponíveis.'
      }
    }
  }

  ctx.one('[data-monitor-refresh]').addEventListener('click', (event) => refresh(event.currentTarget))
  ctx.one('[data-live]').addEventListener('change', (event) => {
    clearInterval(interval)
    if (event.currentTarget.checked) {
      void refresh()
      interval = setInterval(() => {
        if (!document.hidden) void refresh()
      }, 4_000)
    }
  })
  ctx.cleanup(() => clearInterval(interval))
  ctx.one('[data-analyze]').addEventListener('click', (event) => ctx.perform(event.currentTarget, async () => {
    const diagnostics = await ctx.system('diagnostics')
    if (ctx.active) ctx.one('[data-diagnostics]').innerHTML = renderDiagnostic(diagnostics)
  }))
  ctx.one('[data-inspect-network]').addEventListener('click', (event) => ctx.perform(event.currentTarget, async () => {
    const result = await ctx.system('diagnostics:network')
    if (!ctx.active) return
    const network = ctx.one('[data-network]')
    network.innerHTML = result?.interfaces?.length ? `<details open><summary>Interfaces de rede</summary><div class="panels-details">${result.interfaces.map((item) => `<div class="panels-row"><div><strong>${esc(item.name)}</strong><small>${esc(objectSummary(item, ['ipv4', 'ipv6', 'gateway', 'dns']))}</small></div></div>`).join('')}</div></details>` : empty('Nenhuma interface de rede disponível', 'Verifique se há um adaptador ativo.')
  }))
  ctx.one('[data-record]').addEventListener('click', (event) => ctx.perform(event.currentTarget, async () => {
    const sample = await ctx.system('telemetry')
    if (!ctx.active) return
    samples = [...samples, { at: Date.now(), cpu: sample.cpu?.usage, gpu: sample.gpu?.[0]?.usage, ram: sample.memory?.usage }].slice(-2)
    const [first, second] = samples
    const percent = (value) => numeric(value) !== null ? `${Number(value).toFixed(1).replace('.', ',')}%` : '—'
    const delta = (a, b) => numeric(a) !== null && numeric(b) !== null ? `${Number(b - a).toLocaleString('pt-BR', { maximumFractionDigits: 1, signDisplay: 'exceptZero' })} p.p.` : '—'
    ctx.one('[data-compare]').innerHTML = `<div class="panels-reader"><table class="panels-table"><thead><tr><th>Métrica</th><th>${esc(date(first.at))}</th>${second ? `<th>${esc(date(second.at))}</th><th>Variação</th>` : ''}</tr></thead>
      <tbody>${[['CPU', 'cpu'], ['GPU', 'gpu'], ['RAM', 'ram']].map(([label, key]) => `<tr><td>${label}</td><td>${percent(first[key])}</td>${second ? `<td>${percent(second[key])}</td><td>${esc(delta(first[key], second[key]))}</td>` : ''}</tr>`).join('')}</tbody></table></div>`
  }, 'Medição registrada.'))
  mountTempCleanup(ctx)
  void refresh()
  void refreshPower()
}


function mountTempCleanup(ctx) {
  const content = ctx.one('[data-temp-cleanup]')
  let state
  async function load() {
    state = await ctx.system('temp:list')
    if (!ctx.active) return
    if (!state?.supported) {
      content.innerHTML = empty('Limpeza indisponível', 'A quarentena de temporários está disponível no aplicativo para Windows.', 'archive')
      return
    }
    const { files, batches, minimumDays } = state
    content.innerHTML = `<div class="panels-stack">
      <p class="panels-note">Arquivos temporários com pelo menos ${esc(minimumDays)} dias. Os itens permanecem recuperáveis até a exclusão definitiva da quarentena.</p>
      ${files.length ? `<form class="panels-form" data-temp-form>
        <label class="panels-check"><input type="checkbox" data-temp-select-all> Selecionar até 120 arquivos</label>
        <div class="panels-reader">${files.map((file) => `<div class="panels-row"><label class="panels-check"><input type="checkbox" name="file" value="${esc(file.name)}"> ${esc(file.name)}</label><small>${esc(bytes(file.size))} · ${esc(date(file.modified))}</small></div>`).join('')}</div>
        <div class="panels-actions">${button('Mover para quarentena', { icon: 'archive', type: 'submit' })}</div>
      </form>` : empty('Nenhum temporário elegível', 'Os arquivos recentes ficam de fora da limpeza.', 'archive')}
      ${batches.length ? `<div><h3>Quarentena</h3><p class="panels-note">O espaço em disco é liberado quando o lote é excluído definitivamente.</p><div class="panels-details">${batches.map((batch) => `<div class="panels-row">
        <div><strong>${esc(date(batch.created))}</strong><small>${esc(batch.files)} arquivos · ${esc(bytes(batch.totalBytes))}</small></div>
        <div class="panels-actions">${button('Restaurar lote', { attrs: `data-temp-action="restore" data-temp-id="${esc(batch.id)}"` })}${button('Excluir definitivamente', { icon: 'trash', style: 'ghost', attrs: `data-temp-action="purge" data-temp-id="${esc(batch.id)}"` })}</div>
      </div>`).join('')}</div></div>` : ''}
    </div>`
  }
  ctx.one('[data-temp-search]').addEventListener('click', (event) => ctx.perform(event.currentTarget, load))
  content.addEventListener('change', (event) => {
    if (event.target.matches('[data-temp-select-all]')) {
      for (const [index, control] of [...content.querySelectorAll('input[name=file]')].entries()) control.checked = event.target.checked && index < 120
    }
  })
  content.addEventListener('submit', (event) => {
    if (!event.target.matches('[data-temp-form]')) return
    event.preventDefault()
    const names = [...new FormData(event.target).getAll('file')]
    if (!names.length || names.length > 120) return ctx.status('Selecione entre 1 e 120 arquivos.', 'error')
    void ctx.perform(event.target, async () => {
      const result = await ctx.system('temp:quarantine', { names })
      await load()
      ctx.status(`${result.moved.length} para quarentena · ${result.skipped.length} ignorados.`)
    })
  })
  content.addEventListener('click', (event) => {
    const control = event.target.closest('[data-temp-action]')
    if (!control) return
    void ctx.perform(control, async () => {
      const result = await ctx.system(`temp:${control.dataset.tempAction}`, { id: control.dataset.tempId })
      await load()
      ctx.status(control.dataset.tempAction === 'restore'
        ? `${result.restored.length} restaurados · ${result.skipped.length} ignorados.`
        : `${result.purged} excluídos · ${bytes(result.totalBytes)} liberados${result.skipped?.length ? ` · ${result.skipped.length} ignorados` : ''}.`)
    })
  })
}

export function mountDesktop(ctx) {
  ctx.view.innerHTML = [
    desktopNativeSections(),
    section('Aparência do Windows', `<div class="panels-stack">
      <div class="panels-row"><div><strong>Papel de parede</strong><small>Escolha uma imagem local ou recupere o plano de fundo anterior.</small></div><div class="panels-actions">${button('Escolher imagem', { icon: 'picture', attrs: 'data-wallpaper' })}${button('Restaurar', { style: 'ghost', attrs: 'data-wallpaper-restore' })}</div></div>
      <div class="panels-row"><div><strong>Área de trabalho limpa</strong><small>Controle a visibilidade dos ícones sem alterar os arquivos.</small></div><div class="panels-actions">${button('Ocultar ícones', { attrs: 'data-icons="hide"' })}${button('Mostrar ícones', { style: 'ghost', attrs: 'data-icons="show"' })}</div></div>
      <form class="panels-row panels-form-inline" data-arrange><label class="panels-field panels-grow">Organização de janelas<select name="mode"><option value="cascade">Cascata</option><option value="vertical">Lado a lado</option><option value="horizontal">Empilhadas</option><option value="showDesktop">Mostrar área de trabalho</option></select></label>${button('Aplicar', { type: 'submit' })}</form>
      <form class="panels-row panels-form-inline" data-volume><label class="panels-field panels-grow">Volume do sistema<input type="range" name="volume" min="0" max="100" step="1" value="50" disabled></label><output name="output">—</output>${button('Aplicar', { icon: 'volume', type: 'submit', attrs: 'disabled' })}${button('Alternar mudo', { style: 'ghost', attrs: 'data-mute' })}</form>
      <div class="panels-row"><div><strong>Sessão de trabalho</strong></div><div class="panels-actions">${button('Bloquear', { icon: 'shield', attrs: 'data-lock' })}${button('Reiniciar', { icon: 'refresh', attrs: 'data-session="restart"' })}${button('Desligar', { attrs: 'data-session="shutdown"' })}</div></div>
    </div>`, { icon: 'monitor' }),
    `<div class="panels-grid two">${section('Aplicativos', '<div data-apps></div>', { icon: 'terminal' })}
    ${section('Serviços online', `<div class="panels-tags">${desktopServices.map(([id, name]) => button(name, { icon: 'external', attrs: `data-service="${id}"` })).join('')}</div><p class="panels-note panels-details">Cada serviço abre no navegador padrão e usa a sessão da sua conta.</p>`, { icon: 'external' })}</div>`,
    section('Arquivos e pastas', `<div class="panels-stack">
      <div class="panels-row"><div><strong data-directory-label>Nenhuma pasta selecionada</strong></div>${button('Selecionar pasta', { icon: 'folder', attrs: 'data-directory' })}</div>
      <form class="panels-form-inline" data-file-search><label class="panels-field panels-grow">Pesquisar arquivos pelo nome<input name="query" required maxlength="120"></label>${button('Pesquisar', { icon: 'search', type: 'submit' })}</form>
      <div data-files></div>
      <form class="panels-form" data-file-create><div class="panels-form-inline">
        <label class="panels-field">Tipo<select name="kind"><option value="folder">Pasta</option><option value="file">Arquivo de texto</option></select></label>
        <label class="panels-field panels-grow">Nome<input name="name" required maxlength="120"></label>
        ${button('Criar', { icon: 'plus', type: 'submit' })}</div>
        <label data-file-content hidden>Conteúdo<textarea name="content" rows="4" maxlength="100000"></textarea></label>
      </form>
      <details><summary>Renomear um arquivo na pasta escolhida</summary><form class="panels-form-inline panels-details" data-file-rename><label class="panels-field panels-grow">Nome atual<input name="oldName" required maxlength="180"></label><label class="panels-field panels-grow">Novo nome<input name="newName" required maxlength="180"></label>${button('Renomear', { icon: 'save', type: 'submit' })}</form></details>
    </div>`, { icon: 'folder', description: 'As operações começam em uma pasta escolhida por você.' }),
  ].join('')
  let directory
  const volume = ctx.one('[data-volume]')
  const apps = ctx.one('[data-apps]')

  async function readVolume() {
    try {
      const result = await ctx.system('audio:get')
      if (!ctx.active || !result) return
      volume.elements.volume.disabled = false
      volume.querySelector('[type="submit"]').disabled = false
      volume.elements.volume.value = result.value
      volume.elements.output.value = result.muted ? `${result.value}% (mudo)` : `${result.value}%`
    } catch {
      if (ctx.active) volume.elements.output.value = 'Indisponível'
    }
  }

  async function listApps() {
    try {
      const result = await ctx.system('apps:list')
      if (!ctx.active) return
      apps.innerHTML = result?.apps?.length ? `<div class="panels-tags">${result.apps.map(({ id, name }) => button(name, { icon: 'external', attrs: `data-app="${esc(id)}"` })).join('')}</div>` : empty('Nenhum aplicativo listado', 'Os atalhos locais usam os aplicativos do sistema.')
    } catch (error) {
      if (ctx.active) apps.innerHTML = empty('Atalhos locais indisponíveis', error?.message || 'Abra o aplicativo desktop.')
    }
  }

  ctx.one('[data-wallpaper]').addEventListener('click', (event) => ctx.perform(event.currentTarget, async () => {
    const path = await ctx.pick('image')
    if (path) await ctx.system('desktop:wallpaper', { path })
  }))
  ctx.one('[data-wallpaper-restore]').addEventListener('click', (event) => ctx.perform(event.currentTarget, () => ctx.system('desktop:wallpaperRestore')))
  for (const control of ctx.all('[data-icons]')) control.addEventListener('click', () => ctx.perform(control, () => ctx.system('desktop:icons', { visible: control.dataset.icons === 'show' })))
  ctx.one('[data-arrange]').addEventListener('submit', (event) => {
    event.preventDefault()
    const form = event.currentTarget
    void ctx.perform(form, () => ctx.system('windows:arrange', { mode: form.elements.mode.value }))
  })
  volume.elements.volume.addEventListener('input', () => { volume.elements.output.value = `${volume.elements.volume.value}%` })
  volume.addEventListener('submit', (event) => {
    event.preventDefault()
    void ctx.perform(volume, async () => {
      await ctx.system('audio:set', { value: Number(volume.elements.volume.value) })
      await readVolume()
    })
  })
  ctx.one('[data-mute]').addEventListener('click', (event) => ctx.perform(event.currentTarget, async () => {
    await ctx.system('audio:key', { key: 'mute' })
    await readVolume()
  }))
  ctx.one('[data-lock]').addEventListener('click', (event) => ctx.perform(event.currentTarget, () => ctx.system('workstation:lock')))
  for (const control of ctx.all('[data-session]')) control.addEventListener('click', () => ctx.perform(control, () => ctx.invoke(`desktop:${control.dataset.session}`)))
  apps.addEventListener('click', (event) => {
    const control = event.target.closest('[data-app]')
    if (control) void ctx.perform(control, () => ctx.system('apps:open', { id: control.dataset.app }))
  })
  for (const control of ctx.all('[data-service]')) control.addEventListener('click', () => ctx.perform(control, () => ctx.invoke('desktop:link', { id: control.dataset.service })))
  ctx.one('[data-directory]').addEventListener('click', async (event) => {
    const path = await ctx.perform(event.currentTarget, () => ctx.pick('directory'))
    if (path && ctx.active) {
      directory = path
      ctx.one('[data-directory-label]').textContent = path
      ctx.one('[data-files]').replaceChildren()
    }
  })
  ctx.one('[data-file-search]').addEventListener('submit', (event) => {
    event.preventDefault()
    if (!directory) return ctx.status('Selecione uma pasta primeiro.', 'error')
    const form = event.currentTarget
    void ctx.perform(form, async () => {
      const result = await ctx.system('files:search', { directory, query: form.elements.query.value })
      if (!ctx.active) return
      const files = Array.isArray(result) ? result : result?.results || []
      ctx.one('[data-files]').innerHTML = files.length ? `<div class="panels-reader">${files.map((item) => `<div class="panels-row"><div><strong>${esc(item.path || item.name || item)}</strong></div></div>`).join('')}</div>` : empty('Nenhum arquivo encontrado', 'Tente outro nome ou outra pasta.', 'search')
    })
  })
  const fileForm = ctx.one('[data-file-create]')
  fileForm.elements.kind.addEventListener('change', () => {
    ctx.one('[data-file-content]').hidden = fileForm.elements.kind.value !== 'file'
  })
  fileForm.addEventListener('submit', (event) => {
    event.preventDefault()
    if (!directory) return ctx.status('Selecione uma pasta primeiro.', 'error')
    const { kind, name, content } = fileForm.elements
    void ctx.perform(fileForm, async () => {
      await ctx.system(kind.value === 'file' ? 'files:write' : 'files:mkdir', { directory, name: name.value, content: content.value })
      name.value = ''
      content.value = ''
    }, 'Item criado na pasta selecionada.')
  })
  ctx.one('[data-file-rename]').addEventListener('submit', (event) => {
    event.preventDefault()
    if (!directory) return ctx.status('Selecione uma pasta primeiro.', 'error')
    const form = event.currentTarget
    const { oldName, newName } = form.elements
    void ctx.perform(form, async () => {
      await ctx.system('files:rename', { directory, oldName: oldName.value, newName: newName.value })
      form.reset()
      ctx.one('[data-files]').replaceChildren()
    }, 'Arquivo renomeado.')
  })
  mountDesktopNative(ctx)
  void readVolume()
  void listApps()
}
