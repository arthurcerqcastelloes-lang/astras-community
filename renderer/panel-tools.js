import { button, date, empty, esc, section } from './panels.js'

const projectCommands = [
  ['git-status', 'Status do Git'],
  ['git-diff', 'Alterações do Git'],
  ['npm-test', 'Testes npm'],
  ['npm-build', 'Compilar com npm'],
  ['npm-install', 'Instalar dependências npm'],
  ['python-test', 'Testes Python'],
]

export function mountProjects(ctx) {
  ctx.view.innerHTML = [
    section('Pastas autorizadas', `<div class="panels-form-inline"><label class="panels-field panels-grow">Projeto<select data-project-select><option>Carregando projetos…</option></select></label><div class="panels-actions" data-project-actions></div></div>`, {
      icon: 'folder', tools: button('Adicionar projeto', { icon: 'plus', style: 'primary', attrs: 'data-project-add' }),
    }),
    `<div data-project-content class="panels-stack" hidden><div class="panels-grid panels-projects">
      ${section('Arquivos', '<label class="panels-field">Filtrar por nome<input type="search" data-project-filter></label><div class="panels-project-files panels-details" data-project-files></div>', { icon: 'folder' })}
      ${section('Editor', `<div data-project-editor-state>${empty('Selecione um arquivo', 'Arquivos de texto autorizados abrem neste editor.', 'terminal')}</div>
        <form class="panels-form panels-code" data-editor hidden><label><span data-current-file></span><textarea name="code" spellcheck="false" wrap="off" aria-label="Conteúdo do arquivo"></textarea></label>
        <div class="panels-actions">${button('Salvar arquivo', { type: 'submit', icon: 'save', style: 'primary' })}${button('Restaurar backup', { icon: 'archive', attrs: 'data-restore-file' })}</div></form>`, { icon: 'terminal' })}
      </div>
      ${section('Comandos do projeto', `<form class="panels-form-inline" data-project-run><label class="panels-field panels-grow">Comando<select name="command">
        ${projectCommands.map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select></label>${button('Executar', { icon: 'run', type: 'submit' })}${button('Interromper comando', { attrs: 'data-project-stop disabled', style: 'ghost' })}</form>
        <div class="panels-details" data-project-output></div>`, { icon: 'terminal' })}</div>`,
  ].join('')
  let projects = []
  let projectId = ''
  let fileName = ''
  let files = []
  let fileRequest = 0
  let projectRequest = 0
  const drafts = new Map()
  const select = ctx.one('[data-project-select]')
  const content = ctx.one('[data-project-content]')
  const actions = ctx.one('[data-project-actions]')
  const editor = ctx.one('[data-editor]')
  const editorState = ctx.one('[data-project-editor-state]')
  const fileList = ctx.one('[data-project-files]')
  const filter = ctx.one('[data-project-filter]')
  const commandOutput = ctx.one('[data-project-output]')
  const stopProject = ctx.one('[data-project-stop]')
  let runningProject

  function draftId(project, file) {
    return JSON.stringify([project, file])
  }

  function renderFiles() {
    const query = filter.value.trim().toLocaleLowerCase('pt-BR')
    const matching = files.filter((item) => item.toLocaleLowerCase('pt-BR').includes(query))
    fileList.innerHTML = matching.length ? matching.map((file) => `<button type="button" class="button ghost panels-file" data-project-file="${esc(file)}" aria-current="${file === fileName}">${esc(file)}${drafts.has(draftId(projectId, file)) ? ' •' : ''}</button>`).join('') : empty('Nenhum arquivo encontrado', 'Experimente outro filtro.', 'folder')
  }

  function showEditor(path, data) {
    fileName = path
    editorState.hidden = true
    editor.hidden = false
    ctx.one('[data-current-file]').textContent = path
    editor.elements.code.value = drafts.get(draftId(projectId, path)) ?? data
    renderFiles()
  }

  async function loadFile(path) {
    const revision = ++fileRequest
    const id = projectId
    const draft = drafts.get(draftId(id, path))
    const result = draft === undefined ? await ctx.invoke('projects:read', { id, path }) : { content: draft }
    if (ctx.active && revision === fileRequest && id === projectId) showEditor(path, result.content)
  }

  async function chooseProject(id) {
    const revision = ++projectRequest
    ++fileRequest
    projectId = id
    fileName = ''
    files = []
    filter.value = ''
    content.hidden = !id
    editor.hidden = true
    editorState.hidden = false
    commandOutput.replaceChildren()
    actions.innerHTML = id ? [
      button('Abrir pasta', { icon: 'folder', attrs: 'data-open-project="explorer"' }),
      button('Abrir no VS Code', { icon: 'terminal', attrs: 'data-open-project="code"' }),
      button('Revogar pasta', { style: 'ghost', attrs: 'data-remove-project' }),
    ].join('') : ''
    if (!id) return
    fileList.innerHTML = '<p class="panels-note">Carregando arquivos…</p>'
    try {
      const result = await ctx.invoke('projects:files', { id })
      if (ctx.active && revision === projectRequest) {
        files = (result.files || []).filter((item) => typeof item === 'string')
        renderFiles()
      }
    } catch (error) {
      if (ctx.active && revision === projectRequest) {
        fileList.innerHTML = empty('Arquivos indisponíveis', error?.message || 'A pasta pode ter sido movida.', 'folder')
      }
    }
  }

  async function refresh(project = projectId) {
    const result = await ctx.invoke('projects:list')
    if (!ctx.active) return
    projects = result.projects || []
    const chosen = projects.find(({ id }) => id === project) || projects[0]
    select.innerHTML = projects.length ? projects.map(({ id, name, path }) => `<option value="${esc(id)}">${esc(name || path)}</option>`).join('') : '<option value="">Escolha uma pasta para começar</option>'
    select.value = chosen?.id || ''
    await chooseProject(select.value)
  }

  select.addEventListener('change', () => void ctx.perform(select, () => chooseProject(select.value)))
  filter.addEventListener('input', renderFiles)
  fileList.addEventListener('click', (event) => {
    const control = event.target.closest('[data-project-file]')
    if (control) void ctx.perform(control, () => loadFile(control.dataset.projectFile))
  })
  editor.elements.code.addEventListener('input', () => {
    if (projectId && fileName) drafts.set(draftId(projectId, fileName), editor.elements.code.value)
  })
  editor.addEventListener('submit', (event) => {
    event.preventDefault()
    const id = projectId
    const path = fileName
    const content = editor.elements.code.value
    if (!id || !path) return
    void ctx.perform(editor, async () => {
      await ctx.invoke('projects:write', { id, path, content })
      if (drafts.get(draftId(id, path)) === content) drafts.delete(draftId(id, path))
      if (ctx.active && projectId === id) renderFiles()
    })
  })
  ctx.one('[data-restore-file]').addEventListener('click', (event) => {
    const id = projectId
    const path = fileName
    const draft = drafts.get(draftId(id, path))
    void ctx.perform(event.currentTarget, async () => {
      await ctx.invoke('projects:restore', { id, path })
      if (draft === drafts.get(draftId(id, path))) drafts.delete(draftId(id, path))
      if (ctx.active && id === projectId && fileName === path) await loadFile(path)
    })
  })
  ctx.one('[data-project-add]').addEventListener('click', (event) => {
    void ctx.perform(event.currentTarget, async () => {
      const path = await ctx.pick('directory')
      if (!path || !ctx.active) return
      const result = await ctx.invoke('projects:add', { path })
      await refresh(result?.id || result?.project?.id || result?.projects?.find((project) => project.path === path)?.id)
    })
  })
  actions.addEventListener('click', (event) => {
    const control = event.target.closest('[data-open-project], [data-remove-project]')
    if (!control || !projectId) return
    if (control.dataset.openProject) {
      void ctx.perform(control, () => ctx.invoke('projects:open', { id: projectId, editor: control.dataset.openProject }))
    } else {
      void ctx.perform(control, async () => {
        await ctx.invoke('projects:remove', { id: projectId })
        await refresh()
      })
    }
  })
  stopProject.addEventListener('click', () => {
    if (runningProject) void ctx.perform(stopProject, () => ctx.invoke('projects:stop', { id: runningProject }))
  })
  ctx.one('[data-project-run]').addEventListener('submit', (event) => {
    event.preventDefault()
    const form = event.currentTarget
    const control = form.querySelector('button[type=submit]')
    const { value: command } = form.elements.command
    const id = projectId
    if (!id || runningProject) return
    void ctx.perform(control, async () => {
      runningProject = id
      stopProject.disabled = false
      commandOutput.textContent = 'Aguardando o comando…'
      try {
        const result = await ctx.invoke('projects:run', { id, command })
        if (!ctx.active || id !== projectId) return
        commandOutput.innerHTML = `<span class="panels-chip" data-status="${result.exitCode === 0 ? 'completed' : 'failed'}">Código de saída ${esc(result.exitCode ?? '—')}</span>
          ${result.stdout ? `<pre class="panels-terminal panels-reader">${esc(result.stdout)}</pre>` : ''}
          ${result.stderr ? `<pre class="panels-terminal panels-reader">${esc(result.stderr)}</pre>` : ''}
          ${!result.stdout && !result.stderr ? '<p class="panels-note panels-details">O comando terminou sem saída textual.</p>' : ''}`
      } catch (error) {
        if (ctx.active && id === projectId) commandOutput.replaceChildren()
        throw error
      } finally {
        runningProject = undefined
        stopProject.disabled = true
      }
    })
  })
  void ctx.perform(null, () => refresh())
}

export function mountVision(ctx) {
  ctx.view.innerHTML = [
    section('Permissão de captura', `<form class="panels-form" data-vision-settings>
      <label class="panels-check"><input type="checkbox" name="enabled" disabled> Permitir captura de tela</label>
      <label>Aplicativos excluídos<textarea name="exclusions" rows="3" placeholder="Um nome por linha" maxlength="2000"></textarea></label>
      <div class="panels-actions">${button('Salvar preferências', { icon: 'save', type: 'submit' })}</div>
    </form>`, { icon: 'shield' }),
    section('Captura local', `<form class="panels-form" data-vision-capture>
      <div class="panels-form-inline"><label class="panels-field panels-grow">Janela ou monitor<select name="source" required disabled><option value="">Ative a captura para listar fontes</option></select></label>${button('Capturar imagem', { icon: 'picture', type: 'submit', style: 'primary', attrs: 'disabled' })}</div>
      <div data-vision-preview></div>
    </form>`, { icon: 'monitor', tools: button('Atualizar fontes', { icon: 'refresh', attrs: 'data-vision-refresh disabled' }) }),
    `<div data-vision-analysis hidden>${section('Análise da imagem', `<form class="panels-form" data-vision-analyze>
      <label>Pergunta<textarea name="question" required maxlength="4000" rows="3">Que interface está nesta imagem? Descreva os elementos e qualquer mensagem de erro que você consiga ler.</textarea></label>
      <p class="panels-note">Ao enviar, a imagem será compartilhada com o provedor de IA configurado.</p>
      <div class="panels-actions">${button('Enviar imagem para análise', { icon: 'run', type: 'submit', style: 'primary' })}</div>
      <div class="panels-highlights" aria-live="polite" data-vision-result></div>
    </form>`, { icon: 'search' })}</div>`,
  ].join('')
  const settings = ctx.one('[data-vision-settings]')
  const form = ctx.one('[data-vision-capture]')
  const source = form.elements.source
  const refresh = ctx.one('[data-vision-refresh]')
  const analyzePanel = ctx.one('[data-vision-analysis]')
  const analyzeForm = ctx.one('[data-vision-analyze]')
  const preview = ctx.one('[data-vision-preview]')
  let enabled = false
  let screenshot

  function clearImage() {
    screenshot = undefined
    preview.replaceChildren()
    analyzePanel.hidden = true
    ctx.one('[data-vision-result]').replaceChildren()
  }

  function setCapture(value) {
    enabled = value
    source.disabled = true
    form.querySelector('[type=submit]').disabled = true
    refresh.disabled = !enabled
    source.innerHTML = `<option value="">${enabled ? 'Atualize a lista de fontes' : 'Ative a captura para listar fontes'}</option>`
    if (!enabled) clearImage()
  }

  async function loadSources() {
    if (!enabled) return
    const available = await ctx.invoke('vision:sources')
    if (!ctx.active || !enabled) return
    const sources = Array.isArray(available) ? available : available?.sources || []
    source.innerHTML = sources.map(({ id, name }) => `<option value="${esc(id)}">${esc(name)}</option>`).join('') || '<option value="">Nenhuma fonte disponível</option>'
    source.disabled = !sources.length
    form.querySelector('[type=submit]').disabled = source.disabled
  }

  settings.addEventListener('submit', (event) => {
    event.preventDefault()
    void ctx.perform(settings, async () => {
      const enabled = settings.elements.enabled.checked
      const excludedApps = settings.elements.exclusions.value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean)
      await ctx.invoke('settings:set', { screenCapture: enabled, excludedApps })
      clearImage()
      setCapture(enabled)
      await loadSources()
    }, 'Preferências salvas.')
  })
  refresh.addEventListener('click', () => void ctx.perform(refresh, loadSources))
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    if (!enabled || !source.value) return
    void ctx.perform(form, async () => {
      const result = await ctx.invoke('vision:capture', { id: source.value })
      if (!ctx.active || !enabled || !result?.dataUrl?.startsWith('data:image/png;base64,')) return
      screenshot = result
      preview.innerHTML = `<figure class="panels-capture"><img class="panels-preview" alt="${esc(result.name || 'Imagem capturada')}" src="${esc(result.dataUrl)}"><figcaption class="panels-row"><span>${esc(result.name)}</span>${button('Limpar captura', { icon: 'trash', attrs: 'data-clear-screenshot', style: 'ghost' })}</figcaption></figure>`
      ctx.one('[data-clear-screenshot]').addEventListener('click', clearImage)
      ctx.one('[data-vision-result]').replaceChildren()
      analyzePanel.hidden = false
    })
  })
  analyzeForm.addEventListener('submit', (event) => {
    event.preventDefault()
    if (!screenshot) return
    const current = screenshot
    void ctx.perform(analyzeForm, async () => {
      if (current.dataUrl.length > 5_592_430) throw new Error('A imagem excede o limite do provedor. Capture uma janela menor.')
      const result = await ctx.invoke('ai:send', {
        message: analyzeForm.elements.question.value,
        attachments: [{ name: 'captura.png', mime: 'image/png', data: current.dataUrl.slice('data:image/png;base64,'.length) }],
        transient: true,
      })
      if (ctx.active && screenshot === current) ctx.one('[data-vision-result]').textContent = result?.text || result?.message?.content || result?.reply || ''
    })
  })
  void ctx.perform(null, async () => {
    const result = await ctx.invoke('settings:get')
    if (!ctx.active) return
    settings.elements.enabled.disabled = false
    settings.elements.enabled.checked = Boolean(result.screenCapture)
    settings.elements.exclusions.value = (result.excludedApps || []).join('\n')
    setCapture(Boolean(result.screenCapture))
    await loadSources()
  })
}


function portableStep({ action, payload, fallback }) {
  return fallback ? { action, payload, fallback: { action: fallback.action, payload: fallback.payload } } : { action, payload }
}

function downloadManifest(manifest) {
  const file = new Blob([JSON.stringify(manifest, null, 2) + '\n'], { type: 'application/json' })
  const location = URL.createObjectURL(file)
  const anchor = document.createElement('a')
  anchor.download = manifest.id + '.json'
  anchor.href = location
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(location), 2_000)
}

export function mountExtensions(ctx) {
  ctx.view.innerHTML = [
    section('Pacotes instalados', '<div class="panels-stack" data-extension-list></div>', {
      icon: 'archive', description: 'Pacotes JSON fornecem modelos de rotina com ações permitidas pelo aplicativo.',
      tools: button('Instalar pacote JSON', { icon: 'plus', style: 'primary', attrs: 'data-extension-install' }),
    }),
    section('Exportar uma rotina como extensão', `<form class="panels-form" data-manifest-export>
      <label>Rotina de origem<select name="routine" required><option value="">Nenhuma rotina selecionada</option></select></label>
      <div class="panels-form-inline"><label class="panels-grow">Nome do pacote<input name="name" required maxlength="80"></label><label class="panels-grow">Identificador<input name="id" required maxlength="90" value="local.minha-rotina" pattern="[a-z][a-z0-9\\-]*(?:\\.[a-z][a-z0-9\\-]*)+" title="Use grupos minúsculos separados por ponto, como local.minha-rotina"></label><label>Versão<input name="version" value="1.0.0" required pattern="(?:0|[1-9][0-9]{0,4})\\.(?:0|[1-9][0-9]{0,4})\\.(?:0|[1-9][0-9]{0,4})" maxlength="17"></label></div>
      <label>Descrição<input name="description" required maxlength="600" placeholder="O que esta rotina automatiza?"></label>
      <div class="panels-actions">${button('Baixar manifesto', { icon: 'save', type: 'submit', attrs: 'disabled' })}</div>
    </form>`, { icon: 'save', description: 'Exporte as ações como modelo manual. Revise o conteúdo antes de compartilhar.' }),
  ].join('')
  const list = ctx.one('[data-extension-list]')
  const exporter = ctx.one('[data-manifest-export]')
  let routines = []
  let installed = []
  let available = []

  function label(id) {
    return available.find((action) => action.id === id)?.label || id
  }

  function render(data) {
    if (!ctx.active) return
    installed = data?.extensions || []
    available = data?.availableActions || []
    list.innerHTML = installed.length ? installed.map((item) => `<article class="panels-task">
      <div class="panels-row"><div><h3>${esc(item.name)}</h3><small>Versão ${esc(item.version)} · Atualizado em ${esc(date(item.updatedAt || item.installedAt))}</small></div><span class="panels-chip" data-status="${item.enabled ? 'ready' : ''}">${item.enabled ? 'Ativo' : 'Inativo'}</span></div>
      ${item.description ? `<p class="panels-note">${esc(item.description)}</p>` : ''}
      <div class="panels-tags">${item.permissions.map((id) => `<span class="panels-chip">${esc(label(id))}</span>`).join('')}</div>
      <div class="panels-actions">${button(item.enabled ? 'Desativar' : 'Ativar', { attrs: `data-extension-action="enable" data-extension-id="${esc(item.id)}"` })}
      ${button('Desinstalar', { icon: 'trash', style: 'ghost', attrs: `data-extension-action="uninstall" data-extension-id="${esc(item.id)}"` })}</div>
      <details><summary>Rotinas e histórico</summary><div class="panels-details">${item.routines.map((routine) => `<div class="panels-row"><div><strong>${esc(routine.name)}</strong><small>${routine.steps.length} ${routine.steps.length === 1 ? 'etapa' : 'etapas'}</small></div>${button('Adicionar às minhas rotinas', { icon: 'plus', attrs: `data-extension-action="add" data-extension-id="${esc(item.id)}" data-extension-routine="${esc(routine.id)}"${item.enabled ? '' : ' disabled'}` })}</div>`).join('')}
      ${item.history?.length ? `<p class="panels-note panels-details">${item.history.map(({ event, at, version }) => `${event === 'install' ? 'Instalado' : 'Atualizado'} · ${esc(version)} · ${esc(date(at))}`).join('<br>')}</p>` : ''}</div></details>
    </article>`).join('') : empty('Nenhum pacote instalado', 'Use um manifesto JSON do A.S.T.R.A.S. para importar modelos de rotina.', 'archive')
  }
  ctx.one('[data-extension-install]').addEventListener('click', (event) => {
    void ctx.perform(event.currentTarget, async () => render(await ctx.invoke('extensions:install')))
  })
  list.addEventListener('click', (event) => {
    const control = event.target.closest('[data-extension-action]')
    if (!control) return
    const { extensionAction: action, extensionId: id, extensionRoutine: routineId } = control.dataset
    const item = installed.find((extension) => extension.id === id)
    if (!item) return
    void ctx.perform(control, async () => {
      if (action === 'enable') render(await ctx.invoke('extensions:setEnabled', { id, enabled: !item.enabled }))
      if (action === 'uninstall') render(await ctx.invoke('extensions:uninstall', { id }))
      if (action === 'add') {
        render(await ctx.invoke('extensions:addRoutine', { id, routineId }))
        ctx.status('Modelo adicionado. Revise a cópia no menu Automações.')
      }
    })
  })
  function setRoutines(data) {
    const selected = exporter.elements.routine.value
    routines = data?.routines || []
    exporter.elements.routine.innerHTML = routines.length
      ? routines.map(({ id, name }) => `<option value="${esc(id)}">${esc(name)}</option>`).join('')
      : '<option value="">Crie uma rotina no menu Automações</option>'
    if (routines.some(({ id }) => id === selected)) exporter.elements.routine.value = selected
    exporter.querySelector('[type=submit]').disabled = !routines.length
  }
  exporter.addEventListener('submit', (event) => {
    event.preventDefault()
    const { routine: selection, name, id, version, description } = exporter.elements
    const routine = routines.find((item) => item.id === selection.value)
    if (!routine) return
    const steps = routine.steps.map(portableStep)
    const permissions = [...new Set(steps.flatMap((step) => step.fallback ? [step.action, step.fallback.action] : [step.action]))].sort()
    downloadManifest({
      manifestVersion: 1, id: id.value, name: name.value.trim(), version: version.value,
      description: description.value.trim(), permissions,
      routines: [{ id: 'modelo', name: routine.name, steps }],
    })
    ctx.status('Manifesto exportado.')
  })
  render()
  ctx.listen('tasks:update', setRoutines)
  void ctx.perform(null, async () => {
    const [extensions, tasks] = await Promise.all([ctx.invoke('extensions:list'), ctx.invoke('tasks:list')])
    render(extensions)
    if (ctx.active) setRoutines(tasks)
  })
}
