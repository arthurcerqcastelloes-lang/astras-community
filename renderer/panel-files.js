import { button, bytes, date, empty, esc, section } from './panels.js'
import './panel-files.css'

const scanCategories = [
  ['largest', 'Arquivos maiores'],
  ['old', 'Arquivos antigos'],
  ['empty', 'Pastas vazias'],
  ['cache', 'Pastas de cache encontradas'],
]

function parentPath(path) {
  return path.split('/').slice(0, -1).join('/')
}

function basename(path) {
  return path.split('/').at(-1)
}

function joinPath(path, name) {
  return path ? `${path}/${name}` : name
}

const sortOptions = [
  ['name', 'Nome'],
  ['size', 'Maior tamanho'],
  ['modified', 'Alteração recente'],
]

function rowEntry(entry, selected) {
  const folder = entry.kind === 'directory'
  const action = folder ? button(entry.name || basename(entry.path), {
    icon: 'folder', style: 'ghost', attrs: `data-files-folder="${esc(entry.path)}"`,
  }) : esc(entry.name || basename(entry.path))
  return `<tr>
      <td><input type="checkbox" data-files-select-path="${esc(entry.path)}" aria-label="Selecionar ${esc(entry.path)}"${selected ? ' checked' : ''}></td>
      <td><div class="filespace-entry-title">${action}</div>${entry.path ? `<small>${esc(entry.path)}</small>` : ''}</td>
      <td>${folder ? 'Pasta' : 'Arquivo'}</td><td>${folder ? '—' : bytes(entry.size)}</td><td>${esc(date(entry.modified))}</td>
    </tr>`
}

function inventoryFile(entry) {
  return `<div class="panels-row"><div class="filespace-path"><strong>${esc(entry.path || 'Raiz')}</strong>
    <small>${[entry.bytes == null ? '' : bytes(entry.bytes), entry.modifiedAt ? date(entry.modifiedAt) : ''].filter(Boolean).join(' · ')}</small>
    </div>${button('Ver na pasta', { icon: 'folder', attrs: `data-inventory-folder="${esc(parentPath(entry.path || ''))}"` })}</div>`
}

function inventoryDuplicates(duplicates) {
  return duplicates.map((item) => `<div class="panels-row"><div class="filespace-path">
      <strong>${item.count || item.paths.length} cópias · ${esc(bytes(item.bytes))} cada</strong>
      <small>Espaço recuperável de até ${esc(bytes(item.savings))}</small>
      <ul class="filespace-paths">${item.paths.map((path) => `<li><button type="button" class="button ghost filespace-path-link" data-inventory-folder="${esc(parentPath(path))}">${esc(path)}</button></li>`).join('')}</ul>
    </div></div>`).join('')
}

function renderInventory(result) {
  const { summary = {}, scannedAt, duplicates = [] } = result
  const summaryLine = [
    `${summary.files || 0} ${summary.files === 1 ? 'arquivo' : 'arquivos'}`, `${summary.folders || 0} ${summary.folders === 1 ? 'pasta' : 'pastas'}`, bytes(summary.bytes),
    summary.skipped ? `${summary.skipped} ignorados` : '', date(scannedAt),
  ].filter(Boolean).join(' · ')
  return `<div class="panels-stack">
    <p class="panels-note">${esc(summaryLine)}${summary.truncated ? ' · Coleta parcial. Escolha uma pasta menor para analisar mais itens.' : ''}</p>
    ${scanCategories.map(([key, label]) => {
      const rows = result[key] || []
      return `<details><summary>${label} (${rows.length})</summary>
        <div class="panels-reader panels-details">${rows.length ? rows.map(inventoryFile).join('') : '<p class="panels-note">Nenhum item encontrado nesta análise.</p>'}</div></details>`
    }).join('')}
    <details${duplicates.length ? ' open' : ''}><summary>Arquivos duplicados (${duplicates.length} ${duplicates.length === 1 ? 'grupo' : 'grupos'})</summary><div class="panels-reader panels-details">${duplicates.length ? inventoryDuplicates(duplicates) : '<p class="panels-note">Nenhum grupo disponível nesta análise.</p>'}</div></details>
  </div>`
}

function renderHistory(records) {
  return records.length ? `<div class="panels-reader">${records.map((item) => `<div class="panels-row"><div class="filespace-path">
    <strong>${esc(item.label || operations[item.kind] || item.kind || 'Alteração de arquivos')}</strong>
    <small>${esc([item.scopeLabel, item.createdAt ? date(item.createdAt) : '', item.count == null ? '' : `${item.count} itens`, item.status ? operationStatuses[item.status] || item.status : ''].filter(Boolean).join(' · '))}</small>
    ${item.items?.some((entry) => entry.error) ? `<ul class="filespace-paths">${item.items.filter((entry) => entry.error).map((entry) => `<li><small>${esc([entry.from || entry.to, entry.error].filter(Boolean).join(' · '))}</small></li>`).join('')}</ul>` : ''}
    </div>${item.canRestore ? button('Restaurar', { icon: 'archive', attrs: `data-files-restore="${esc(item.id)}"` }) : ''}</div>`).join('')}</div>`
    : empty('Nenhuma alteração registrada', 'Os registros aparecem após a execução de uma operação.', 'clock')
}

const operations = {
  mkdir: 'Criar pasta',
  write: 'Criar documento de texto',
  rename: 'Renomear',
  move: 'Mover',
  copy: 'Copiar',
  organize: 'Organizar por tipo',
  quarantine: 'Mover para quarentena',
  pack: 'Compactar em ZIP',
  unpack: 'Extrair ZIP',
}

const operationStatuses = { running: 'Em andamento', completed: 'Executada', partial: 'Parcial', failed: 'Falhou', restored: 'Restaurada' }

function renderPlan(plan) {
  const steps = plan.steps || plan.items || []
  const skipped = plan.skipped || []
  const rows = steps.map((item) => `<div class="panels-row"><div class="filespace-path">
    <strong>${esc(item.from || item.path || item.to || '—')}</strong>
    ${item.to && item.to !== item.path && item.to !== item.from ? `<small>Destino · ${esc(item.to)}</small>` : ''}
    </div></div>`).join('')
  const issues = skipped.map((item) => `<div class="panels-row"><div class="filespace-path"><strong>${esc(item.path || item.from || 'Item ignorado')}</strong><small>${esc(item.reason || '')}</small></div></div>`).join('')
  return `<div class="panels-stack">
    <p class="panels-note">${esc(plan.summary || operations[plan.operation] || 'Revise o plano antes de executar.')}${plan.expiresAt ? ` · Válido até ${esc(date(plan.expiresAt))}` : ''}</p>
    ${rows ? `<div class="panels-reader">${rows}</div>` : ''}
    ${issues ? `<details open><summary>Itens ignorados (${skipped.length})</summary><div class="panels-reader panels-details">${issues}</div></details>` : ''}
  </div>`
}

export function mountFilespace(ctx) {
  ctx.view.innerHTML = `<div class="filespace panels-stack">
    ${section('Pastas autorizadas', `<div class="panels-form-inline">
      <label class="panels-field panels-grow">Pasta de trabalho<select data-files-scope disabled><option value="">Carregando pastas…</option></select></label>
      ${button('Permissões', { icon: 'shield', attrs: 'data-route="permissions"' })}
    </div>
    <p class="panels-note panels-details" data-files-scope-info></p>`, { icon: 'folder', description: 'Selecione uma pasta que você autorizou para leitura.' })}
    <div class="panels-stack" data-files-workspace hidden>
      ${section('Explorar arquivos', `<div class="panels-stack">
        <nav class="filespace-trail" data-files-trail aria-label="Caminho da pasta"></nav>
        <form class="panels-form" data-files-search>
          <div class="panels-form-inline">
            <label class="panels-field panels-grow">Buscar nesta pasta e nas subpastas<input type="search" name="query" maxlength="120" placeholder="Nome do arquivo ou da pasta"></label>
            ${button('Buscar', { icon: 'search', type: 'submit', style: 'primary' })}
            ${button('Limpar busca', { attrs: 'data-files-clear', style: 'ghost' })}
          </div>
          <details><summary>Filtros da busca</summary>
            <div class="panels-grid panels-details">
              <label class="panels-field">Extensão<input name="extension" maxlength="20" placeholder=".pdf"></label>
              <label class="panels-field">Alterado desde<input type="date" name="modifiedFrom"></label>
              <label class="panels-field">Alterado até<input type="date" name="modifiedTo"></label>
              <label class="panels-field">Tamanho mínimo (MiB)<input type="number" name="minSize" min="0.01" max="1000000" step="0.01"></label>
              <label class="panels-field">Tamanho máximo (MiB)<input type="number" name="maxSize" min="0.01" max="1000000" step="0.01"></label>
              <label class="panels-field">Texto no conteúdo<input name="content" maxlength="120"></label>
            </div></details>
        </form>
        <div class="panels-form-inline">
          <label class="panels-field">Ordenar por<select data-files-order>${sortOptions.map(([id, name]) => `<option value="${id}">${name}</option>`).join('')}</select></label>
          <p class="panels-note" data-files-count role="status"></p>
        </div>
        <div data-files-results></div>
      </div>`, {
        icon: 'folder',
        tools: button('Abrir pasta no sistema', { icon: 'external', attrs: 'data-files-open' }) + button('Atualizar', { icon: 'refresh', attrs: 'data-files-refresh' }),
      })}
      ${section('Operações', `<div data-files-controls></div><div class="panels-details" data-files-preview hidden></div>`, {
        icon: 'archive', description: 'Revise a seleção e o destino antes de executar.',
      })}
      ${section('Análise e limpeza', `<form class="panels-form" data-inventory-scan>
        <div class="panels-actions"><label class="panels-check"><input type="checkbox" name="duplicates"> Verificar arquivos duplicados</label>${button('Analisar pasta', { icon: 'search', type: 'submit', style: 'primary' })}</div>
        <p class="panels-note">A coleta mostra tamanhos, itens antigos, pastas vazias e outros candidatos para revisão.</p>
      </form><div class="panels-details" data-files-inventory></div>`, { icon: 'search' })}
    </div>
    ${section('Histórico de arquivos', '<div data-files-history><p class="panels-note">Carregando histórico…</p></div>', {
      icon: 'clock', tools: button('Atualizar', { icon: 'refresh', attrs: 'data-files-history-refresh' }),
    })}
  </div>`

  const scopeSelect = ctx.one('[data-files-scope]')
  const scopeInfo = ctx.one('[data-files-scope-info]')
  const workspace = ctx.one('[data-files-workspace]')
  const order = ctx.one('[data-files-order]')
  const trail = ctx.one('[data-files-trail]')
  const results = ctx.one('[data-files-results]')
  const count = ctx.one('[data-files-count]')
  const search = ctx.one('[data-files-search]')
  const controls = ctx.one('[data-files-controls]')
  const preview = ctx.one('[data-files-preview]')
  const inventory = ctx.one('[data-files-inventory]')
  const history = ctx.one('[data-files-history]')
  const selected = new Set()
  let scope
  let scopes = []
  let folder = ''
  let entries = []
  let searchFilters
  let plan
  let revision = 0
  let planRevision = 0
  let emergency = false
  let truncated = false

  function resetPreview() {
    ++planRevision
    plan = undefined
    preview.hidden = true
    preview.replaceChildren()
  }

  function renderTrail() {
    const parts = folder.split('/').filter(Boolean)
    trail.innerHTML = [
      `<button class="button ghost" type="button" data-files-folder="">${esc(scope?.label || scope?.name || 'Raiz')}</button>`,
      ...parts.map((part, index) => `<span aria-hidden="true">/</span><button class="button ghost" type="button" data-files-folder="${esc(parts.slice(0, index + 1).join('/'))}"${index === parts.length - 1 ? ' aria-current="location"' : ''}>${esc(part)}</button>`),
    ].join('')
  }

  function sortedEntries() {
    const sorted = [...entries]
    if (order.value === 'size') return sorted.sort((a, b) => (b.size || 0) - (a.size || 0))
    if (order.value === 'modified') return sorted.sort((a, b) => (Date.parse(b.modified) || 0) - (Date.parse(a.modified) || 0))
    return sorted.sort((a, b) => Number(b.kind === 'directory') - Number(a.kind === 'directory')
      || (a.name || basename(a.path)).localeCompare(b.name || basename(b.path), 'pt-BR'))
  }

  function renderEntries() {
    if (!ctx.active) return
    const sorted = sortedEntries()
    count.textContent = `${sorted.length} ${sorted.length === 1 ? 'item' : 'itens'}${truncated ? ' · Lista parcial' : ''}`
    if (!sorted.length) {
      results.innerHTML = empty(searchFilters ? 'Nenhum resultado encontrado' : 'Pasta vazia', searchFilters ? 'Tente outros filtros.' : 'Os arquivos desta pasta aparecerão aqui.', searchFilters ? 'search' : 'folder')
      return
    }
    results.innerHTML = `<div class="panels-reader filespace-results" tabindex="0" role="region" aria-label="Arquivos da pasta"><table class="panels-table filespace-table">
      <thead><tr><th><input type="checkbox" data-files-all aria-label="Selecionar itens visíveis"${sorted.every((entry) => selected.has(entry.path)) ? ' checked' : ''}></th>
      <th>Nome</th><th>Tipo</th><th>Tamanho</th><th>Alteração</th></tr></thead>
      <tbody>${sorted.map((entry) => rowEntry(entry, selected.has(entry.path))).join('')}</tbody></table></div>`
  }

  function renderControls() {
    if (!ctx.active) return
    const previous = controls.querySelector('[name="operation"]')?.value
    const writable = scope?.access === 'write'
    const operationList = Object.entries(operations).filter(([operation]) => writable
      || (operation === 'copy' && scopes.some((item) => item.access === 'write')))
    if (!operationList.length) {
      controls.innerHTML = '<p class="panels-note">Para alterar arquivos, autorize uma pasta com leitura e escrita em Permissões.</p>'
      return
    }
    controls.innerHTML = `<form class="panels-form" data-files-operation>
      <div class="panels-form-inline"><label class="panels-field panels-grow">Ação<select name="operation">${operationList.map(([id, name]) => `<option value="${id}"${id === previous ? ' selected' : ''}>${name}</option>`).join('')}</select></label>
      <p class="panels-note" data-files-selected>${selected.size} ${selected.size === 1 ? 'item selecionado' : 'itens selecionados'}</p>
      ${button('Limpar seleção', { attrs: `data-files-deselect${selected.size ? '' : ' hidden'}`, style: 'ghost' })}</div>
      <div class="panels-form" data-files-operation-fields></div>
      <div class="panels-actions">${button('Preparar operação', { icon: 'save', type: 'submit', style: 'primary' })}</div>
    </form>`
    showOperationFields()
  }

  function showOperationFields() {
    const operation = controls.querySelector('[name="operation"]')?.value
    const fields = controls.querySelector('[data-files-operation-fields]')
    if (!fields) return
    const hints = {
      mkdir: 'A pasta será criada no caminho escolhido.',
      write: 'Crie um arquivo em UTF-8. O nome deve incluir a extensão desejada, como .txt ou .md.',
      rename: selected.size > 1 ? 'Cada item receberá o prefixo e um número. Os arquivos mantêm sua extensão.' : 'Selecione um item para renomear na mesma pasta.',
      move: 'Informe um destino relativo à pasta autorizada escolhida. Para mover para a raiz, deixe o caminho vazio.',
      copy: 'Informe um destino relativo à pasta autorizada escolhida. Para copiar para a raiz, deixe o caminho vazio.',
      organize: 'Confira os destinos calculados por tipo antes de mover os itens.',
      quarantine: 'Os itens são movidos para a quarentena e ficam disponíveis para restauração no histórico.',
      pack: 'Selecione os itens e informe um caminho de saída terminado em .zip.',
      unpack: 'Selecione um arquivo .zip e informe o nome de uma nova pasta dentro da autorização.',
    }
    const inputs = {
      mkdir: ['Nome da pasta', 'nova-pasta'],
      write: ['Nome do arquivo', 'notas.txt'],
      rename: ['Novo nome', 'nome-atualizado.ext'],
      move: ['Caminho na pasta de destino', 'documentos/arquivados'],
      copy: ['Caminho na pasta de destino', 'documentos/cópias'],
      pack: ['Arquivo ZIP de destino', joinPath(folder, 'pacote.zip')],
      unpack: ['Pasta de extração', joinPath(folder, 'extraído')],
    }
    const input = operation === 'rename' && selected.size > 1 ? ['Prefixo dos novos nomes', 'documento'] : inputs[operation]
    const transfer = operation === 'move' || operation === 'copy'
    const roots = scopes.filter((item) => item.access === 'write')
    fields.innerHTML = `${transfer ? `<label class="panels-field">Pasta autorizada de destino<select name="destinationScopeId" required>
      ${roots.map((item) => `<option value="${esc(item.id)}"${item.id === scope?.id ? ' selected' : ''}>${esc(item.label || item.path)}</option>`).join('')}</select></label>` : ''}
      ${input ? `<label class="panels-field">${input[0]}<input name="destination"${transfer ? '' : ' required'} maxlength="400" placeholder="${esc(input[1])}"></label>` : ''}
      ${operation === 'write' ? '<label class="panels-field">Conteúdo do documento<textarea name="fileContent" rows="7" maxlength="524288"></textarea></label>' : ''}
      <p class="panels-note">${esc(hints[operation])}</p>`
  }

  function clearSelection() {
    selected.clear()
    resetPreview()
    renderControls()
  }

  async function load(next = folder, filters) {
    if (!scope) return
    const request = ++revision
    const scopeId = scope.id
    entries = []
    clearSelection()
    count.textContent = ''
    results.innerHTML = '<p class="panels-note">Carregando arquivos…</p>'
    try {
      const result = filters
        ? await ctx.invoke('filespace:search', { scopeId, path: next, ...filters })
        : await ctx.invoke('filespace:list', { scopeId, ...(next ? { path: next } : {}) })
      if (!ctx.active || request !== revision) return
      folder = typeof result.path === 'string' ? result.path : next
      searchFilters = filters
      entries = result.entries || result.results || []
      truncated = Boolean(result.truncated)
      clearSelection()
      renderTrail()
      renderEntries()
    } catch (error) {
      if (ctx.active && request === revision) {
        count.textContent = ''
        results.innerHTML = empty('Arquivos indisponíveis', error?.message || 'Verifique a autorização e a pasta selecionada.', 'folder')
      }
    }
  }

  async function chooseScope(id) {
    ++revision
    scope = scopes.find((item) => item.id === id)
    const permitted = Boolean(scope) && !emergency
    workspace.hidden = !permitted
    scopeInfo.textContent = emergency ? 'O controle está interrompido. Reative as ações em Permissões.'
      : scope ? `${scope.path} · ${scope.access === 'write' ? 'Leitura e escrita' : 'Leitura'}`
        : 'Adicione uma pasta autorizada em Permissões.'
    folder = ''
    entries = []
    searchFilters = undefined
    clearSelection()
    inventory.replaceChildren()
    search.reset()
    if (permitted) {
      renderTrail()
      await load('')
    }
  }

  async function applyPermissions(result) {
    if (!ctx.active) return
    const previous = scope
    const previouslyStopped = emergency
    emergency = result.emergency === true
    scopes = Array.isArray(result.folders) ? result.folders : []
    scopeSelect.disabled = emergency || !scopes.length
    scopeSelect.innerHTML = scopes.length ? scopes.map(({ id, label, path }) => `<option value="${esc(id)}">${esc(label || path || id)}</option>`).join('') : '<option value="">Nenhuma pasta autorizada</option>'
    const chosen = scopes.find(({ id }) => id === previous?.id) || scopes[0]
    scopeSelect.value = chosen?.id || ''
    if (previous?.id === chosen?.id && previous?.access === chosen?.access && previouslyStopped === emergency && previous) {
      scope = chosen
      renderControls()
      return
    }
    await chooseScope(chosen?.id)
  }

  async function loadPermissions() {
    try {
      await applyPermissions(await ctx.invoke('permissions:get'))
    } catch (error) {
      if (!ctx.active) return
      scopeSelect.disabled = true
      scopeSelect.innerHTML = '<option value="">Pastas indisponíveis</option>'
      scopeInfo.textContent = error?.message || 'As permissões estão indisponíveis.'
    }
  }

  async function loadHistory() {
    try {
      const result = await ctx.invoke('filespace:history')
      if (ctx.active) history.innerHTML = renderHistory(Array.isArray(result) ? result : result?.history || result?.entries || [])
    } catch (error) {
      if (ctx.active) history.innerHTML = empty('Histórico indisponível', error?.message || 'Abra o aplicativo desktop para consultar o histórico.', 'clock')
    }
  }

  function doSearch() {
    const { query, extension, modifiedFrom, modifiedTo, content, minSize, maxSize } = search.elements
    const filters = {}
    if (query.value.trim()) filters.query = query.value.trim()
    if (extension.value.trim()) filters.extension = extension.value.trim()
    if (modifiedFrom.value) filters.modifiedFrom = modifiedFrom.value
    if (modifiedTo.value) filters.modifiedTo = modifiedTo.value
    if (content.value.trim()) filters.content = content.value.trim()
    if (minSize.value) filters.minBytes = Math.ceil(Number(minSize.value) * 1024 * 1024)
    if (maxSize.value) filters.maxBytes = Math.floor(Number(maxSize.value) * 1024 * 1024)
    if (!Object.keys(filters).length) return ctx.status('Informe o nome ou um filtro de busca.', 'error')
    return load(folder, filters)
  }

  function browse(path) {
    search.reset()
    resetPreview()
    void load(path)
  }

  function itemAction(event) {
    const target = event.target.closest('[data-files-folder], [data-inventory-folder]')
    if (target) browse(target.dataset.filesFolder ?? target.dataset.inventoryFolder)
  }

  function updateSelected(path, isSelected) {
    if (isSelected) selected.add(path)
    else selected.delete(path)
  }

  scopeSelect.addEventListener('change', () => void chooseScope(scopeSelect.value))
  ctx.one('[data-files-clear]').addEventListener('click', () => browse(folder))
  ctx.one('[data-files-refresh]').addEventListener('click', () => void load(folder, searchFilters))
  ctx.one('[data-files-open]').addEventListener('click', (event) => ctx.perform(event.currentTarget, () => ctx.invoke('filespace:open', { scopeId: scope.id, path: folder })))
  search.addEventListener('submit', (event) => {
    event.preventDefault()
    void doSearch()
  })
  order.addEventListener('change', renderEntries)
  trail.addEventListener('click', itemAction)
  results.addEventListener('click', itemAction)
  inventory.addEventListener('click', itemAction)
  results.addEventListener('change', (event) => {
    const input = event.target
    const wasMultiple = selected.size > 1
    if (input.matches('[data-files-select-path]')) {
      updateSelected(input.dataset.filesSelectPath, input.checked)
    } else if (input.matches('[data-files-all]')) {
      entries.forEach((entry) => updateSelected(entry.path, input.checked))
      renderEntries()
    } else {
      return
    }
    controls.querySelector('[data-files-selected]')?.replaceChildren(`${selected.size} ${selected.size === 1 ? 'item selecionado' : 'itens selecionados'}`)
    if (wasMultiple !== (selected.size > 1) && controls.querySelector('[name="operation"]')?.value === 'rename') showOperationFields()
    const deselect = controls.querySelector('[data-files-deselect]')
    if (deselect) deselect.hidden = !selected.size
    const selectAll = results.querySelector('[data-files-all]')
    if (selectAll) {
      selectAll.checked = selected.size === entries.length
      selectAll.indeterminate = selected.size > 0 && selected.size < entries.length
    }
    resetPreview()
  })
  controls.addEventListener('change', (event) => {
    resetPreview()
    if (event.target.name === 'operation') showOperationFields()
  })
  controls.addEventListener('input', resetPreview)
  controls.addEventListener('click', (event) => {
    if (event.target.closest('[data-files-deselect]')) {
      clearSelection()
      renderEntries()
    }
  })
  controls.addEventListener('submit', (event) => {
    event.preventDefault()
    const form = event.target
    const kind = form.elements.operation.value
    const destination = form.elements.destination?.value.trim()
    const paths = [...selected]
    const scopeId = scope.id
    resetPreview()
    const at = planRevision
    if (!['mkdir', 'write'].includes(kind) && paths.length === 0) return ctx.status('Selecione pelo menos um item.', 'error')
    if (kind === 'unpack' && paths.length !== 1) return ctx.status('Selecione um único arquivo ZIP.', 'error')
    if (kind !== 'pack' && paths.length > 48 && !['mkdir', 'write'].includes(kind)) return ctx.status('Selecione até 48 itens para esta operação.', 'error')
    if (kind === 'unpack' && !paths[0].toLowerCase().endsWith('.zip')) return ctx.status('Selecione um arquivo ZIP.', 'error')
    void ctx.perform(form, async () => {
      if (kind === 'pack' || kind === 'unpack') {
        const payload = kind === 'pack' ? { scopeId, paths, output: destination } : { scopeId, archive: paths[0], output: destination }
        const archive = await ctx.invoke(`inventory:${kind}`, payload)
        if (scope?.id === scopeId && ctx.active) await load(folder, searchFilters)
        ctx.status(`${kind === 'pack' ? 'ZIP criado' : 'ZIP extraído'} · ${archive.files} arquivos · ${archive.path}`)
        return
      }
      const request = { scopeId, operation: kind }
      if (kind !== 'mkdir' && kind !== 'write') request.paths = paths
      if (kind === 'mkdir' || kind === 'write') {
        request.destination = folder
        request.name = destination
        if (kind === 'write') request.content = form.elements.fileContent.value
      } else if (kind === 'move' || kind === 'copy') {
        request.destination = destination || ''
        request.destinationScopeId = form.elements.destinationScopeId.value
      } else if (kind === 'rename') {
        if (paths.length > 1) request.prefix = destination
        else request.name = destination
      } else if (kind === 'organize') request.destination = folder
      const result = await ctx.invoke('filespace:plan', request)
      if (!ctx.active || at !== planRevision) return
      plan = result
      preview.hidden = false
      preview.innerHTML = `${renderPlan(plan)}<div class="panels-actions panels-details">
        ${plan.id ? button('Executar plano', { icon: 'run', attrs: 'data-files-commit', style: 'primary' }) : ''}
        ${button('Fechar revisão', { attrs: 'data-files-plan-close', style: 'ghost' })}</div>`
      preview.setAttribute('tabindex', '-1')
      preview.focus()
    })
  })
  preview.addEventListener('click', (event) => {
    if (event.target.closest('[data-files-plan-close]')) resetPreview()
    const control = event.target.closest('[data-files-commit]')
    if (!control || !plan?.id) return
    const id = plan.id
    void ctx.perform(control, async () => {
      const result = await ctx.invoke('filespace:commit', { planId: id })
      if (!ctx.active) return
      resetPreview()
      await Promise.all([load(folder, searchFilters), loadHistory()])
      ctx.status(result?.status === 'partial' ? 'Operação parcial. Consulte os detalhes no histórico.' : 'Operação registrada no histórico.',
        result?.status === 'partial' ? 'error' : 'success')
    })
  })
  ctx.one('[data-inventory-scan]').addEventListener('submit', (event) => {
    event.preventDefault()
    const form = event.target
    const scopeId = scope.id
    const scanPath = folder
    void ctx.perform(form, async () => {
      inventory.textContent = 'Analisando…'
      try {
        const result = await ctx.invoke('inventory:scan', { scopeId, path: scanPath, findDuplicates: form.elements.duplicates.checked })
        if (ctx.active && scope?.id === scopeId) inventory.innerHTML = renderInventory(result)
      } catch (error) {
        inventory.replaceChildren()
        throw error
      }
    })
  })
  ctx.one('[data-files-history-refresh]').addEventListener('click', () => void loadHistory())
  history.addEventListener('click', (event) => {
    const control = event.target.closest('[data-files-restore]')
    if (control) void ctx.perform(control, async () => {
      await ctx.invoke('filespace:restore', { id: control.dataset.filesRestore })
      await Promise.all([load(folder, searchFilters), loadHistory()])
    }, 'Restauração registrada no histórico.')
  })
  ctx.listen('permissions:update', (result) => {
    void applyPermissions(result)
    void loadHistory()
  })
  void loadPermissions()
  void loadHistory()
}
