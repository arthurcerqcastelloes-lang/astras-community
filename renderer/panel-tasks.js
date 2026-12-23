import { button, date, empty, esc, section } from './panels.js'

const taskLabels = {
  planning: 'Planejando', queued: 'Na fila', running: 'Em execução', paused: 'Pausada',
  waiting_approval: 'Aguardando aprovação', completed: 'Concluída', failed: 'Falhou', canceled: 'Cancelada',
}
const triggers = { manual: 'Manual', daily: 'Horário diário', voice: 'Comando de voz', shortcut: 'Atalho' }
const week = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const emptySnapshot = { tasks: [], routines: [], actions: [], emergencyStopped: false }

function taskSnapshot(ctx, handle) {
  ctx.listen('tasks:update', handle)
  void ctx.perform(null, async () => {
    const snapshot = await ctx.invoke('tasks:list')
    if (ctx.active) handle(snapshot)
  })
}

function taskState(status) {
  return `<span class="panels-chip" data-status="${esc(status)}">${esc(taskLabels[status] || status)}</span>`
}

function output(value) {
  if (typeof value === 'string') return value
  if (value == null) return ''
  return JSON.stringify(value, null, 2)
}

function actionTitle(action, definitions) {
  return definitions.find(({ id }) => id === action)?.label || action
}

function describeStep(action, payload, definitions) {
  const descriptor = definitions.find(({ id }) => id === action)
  if (!payload || typeof payload !== 'object') return ''
  return Object.entries(payload).map(([key, value]) => {
    const field = descriptor?.fields?.find((item) => item.key === key)
    const choice = field?.options?.find((item) => item.value === value)
    return `${field?.label || key} = ${choice?.label || value}`
  }).join(' · ')
}

function commandLabel(name) {
  return {
    pause: 'Pausar', resume: 'Retomar', cancel: 'Cancelar', retry: 'Tentar de novo', approve: 'Aprovar ação', deny: 'Recusar ação',
  }[name]
}

function taskControls(task) {
  if (task.status === 'waiting_approval') return ['approve', 'deny', 'cancel']
  if (task.status === 'paused') return ['resume', 'cancel']
  if (task.status === 'queued' || task.status === 'running' || task.status === 'planning') return ['pause', 'cancel']
  if (task.status === 'failed') return ['retry']
  return []
}

function renderTask(task, definitions) {
  const complete = task.steps.filter(({ status }) => status === 'completed').length
  const planned = task.steps.length
  const active = task.steps[task.nextIndex]
  const controls = taskControls(task).map((command) => button(commandLabel(command), {
    attrs: `data-task-command="${command}" data-task-id="${esc(task.id)}"`,
    style: command === 'approve' || command === 'resume' ? 'primary' : 'ghost',
  })).join('')
  const steps = task.steps.map((step) => {
    const action = step.variant === 'fallback' && step.fallback ? step.fallback : step
    const result = step.error || output(step.result)
    return `<div class="panels-row">
      <div><strong>${esc(actionTitle(action.action, definitions) || step.label)}</strong><small>${esc(describeStep(action.action, action.payload, definitions))}</small>
      ${result ? `<details><summary>Resultado</summary><pre class="panels-terminal">${esc(result.slice(0, 8000))}</pre></details>` : ''}</div>${taskState(step.status)}
    </div>`
  }).join('')
  return `<article class="panels-task">
    <div class="panels-row"><div><h3>${esc(task.name || task.goal)}</h3><small>${esc(date(task.updatedAt || task.createdAt))}${planned ? ` · ${complete}/${planned} etapas concluídas` : ''}</small></div>${taskState(task.status)}</div>
    ${planned ? `<div class="panels-meter" role="progressbar" aria-label="Progresso" aria-valuemin="0" aria-valuemax="${planned}" aria-valuenow="${complete}"><span style="width:${Math.round(complete / planned * 100)}%"></span></div>` : ''}
    ${task.error ? `<p class="panels-note">${esc(task.error)}</p>` : ''}
    ${task.status === 'waiting_approval' && active ? `<div class="panels-feedback"><strong>${esc(actionTitle(active.variant === 'fallback' ? active.fallback?.action : active.action, definitions))}</strong><p>${esc(describeStep(active.variant === 'fallback' ? active.fallback?.action : active.action, active.variant === 'fallback' ? active.fallback?.payload : active.payload, definitions))}</p></div>` : ''}
    ${controls ? `<div class="panels-actions">${controls}</div>` : ''}
    ${steps ? `<details><summary>Etapas e resultados</summary><div class="panels-details">${steps}</div></details>` : ''}
  </article>`
}

export function mountActivity(ctx) {
  ctx.view.innerHTML = [
    section('Nova tarefa', `<form class="panels-form" data-create-task><label>Objetivo<textarea name="goal" required maxlength="2000" placeholder="Consulte o uso de memória e abra a calculadora" rows="3"></textarea></label><div class="panels-actions">${button('Planejar tarefa', { icon: 'run', type: 'submit', style: 'primary' })}<p class="panels-note">O planejamento usa o provedor de IA selecionado.</p></div></form>`, { icon: 'terminal' }),
    section('Histórico e ações', `<div class="panels-form-inline panels-details"><label class="panels-field panels-grow">Filtrar por situação<select data-task-filter><option value="">Todas as tarefas</option><option value="active">Em andamento</option><option value="waiting_approval">Aguardando aprovação</option><option value="completed">Concluídas</option><option value="failed">Com falhas</option><option value="canceled">Canceladas</option></select></label></div><div class="panels-stack" data-tasks-list></div>`, {
      icon: 'clock', tools: '<div data-task-emergency></div>',
    }),
  ].join('')
  let current = emptySnapshot
  const form = ctx.one('[data-create-task]')
  const list = ctx.one('[data-tasks-list]')
  const filter = ctx.one('[data-task-filter]')
  const emergency = ctx.one('[data-task-emergency]')

  function render() {
    if (!ctx.active) return
    const tasks = [...current.tasks].filter(({ status }) => !filter.value || (filter.value === 'active' ? ['planning', 'queued', 'running', 'waiting_approval', 'paused'].includes(status) : filter.value === status))
    tasks.sort((first, second) => +new Date(second.updatedAt) - +new Date(first.updatedAt))
    const expanded = new Set([...list.querySelectorAll('[data-task-panel]')].filter((item) => item.querySelector('details[open]')).map((item) => item.dataset.taskPanel))
    list.innerHTML = tasks.length ? tasks.map((task) => `<div data-task-panel="${esc(task.id)}">${renderTask(task, current.actions)}</div>`).join('') : empty('Nenhuma tarefa nesta visualização', 'Inicie uma tarefa ou execute uma rotina.', 'clock')
    for (const item of list.querySelectorAll('[data-task-panel]')) {
      const details = item.querySelector('.panels-task > details')
      if (details && expanded.has(item.dataset.taskPanel)) details.open = true
    }
    emergency.innerHTML = current.emergencyStopped
      ? button('Reativar tarefas', { icon: 'run', attrs: 'data-enable-tasks', style: 'primary' })
      : button('Parar todas as tarefas', { icon: 'shield', attrs: 'data-stop-tasks' })
    form.querySelector('button[type=submit]').disabled = Boolean(current.emergencyStopped)
  }

  function apply(data) {
    if (data?.tasks) current = data
    render()
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault()
    void ctx.perform(form, async () => {
      apply(await ctx.invoke('tasks:create', { goal: form.elements.goal.value }))
      if (ctx.active) form.reset()
    })
  })
  filter.addEventListener('change', render)
  list.addEventListener('click', (event) => {
    const control = event.target.closest('[data-task-command]')
    if (!control) return
    const task = current.tasks.find(({ id }) => id === control.dataset.taskId)
    if (!task) return
    const command = control.dataset.taskCommand
    const payload = { id: task.id, command }
    if (command === 'approve' || command === 'deny') {
      const step = task.steps[task.nextIndex]
      if (!step) return
      payload.stepId = step.id
      payload.variant = step.variant
    }
    void ctx.perform(control, async () => apply(await ctx.invoke('tasks:command', payload)))
  })
  emergency.addEventListener('click', (event) => {
    const control = event.target.closest('[data-stop-tasks], [data-enable-tasks]')
    if (!control) return
    const action = control.hasAttribute('data-stop-tasks') ? 'tasks:stop' : 'tasks:unstop'
    void ctx.perform(control, async () => apply(await ctx.invoke(action)))
  })
  render()
  taskSnapshot(ctx, apply)
}

function option(value, label, selected = '') {
  return `<option value="${esc(value)}"${String(value) === String(selected) ? ' selected' : ''}>${esc(label)}</option>`
}

function actionField(field, saved, games) {
  const value = saved ?? ''
  let options = field.options?.length ? field.options : null
  if (field.key === 'id' && field.action === 'launchGame' && games.length) options = games.map(({ id, name }) => ({ value: id, label: name }))
  if (options || field.type === 'select') {
    const items = options || []
    const extra = value && !items.some((item) => String(item.value) === String(value)) ? option(value, value, value) : ''
    return `<label>${esc(field.label)}<select data-field="${esc(field.key)}" required>${option('', 'Selecione', value)}${items.map((item) => option(item.value, item.label, value)).join('')}${extra}</select></label>`
  }
  if (field.type === 'number') {
    return `<label>${esc(field.label)}<input type="number" value="${esc(value)}" min="${esc(field.min ?? '')}" max="${esc(field.max ?? '')}" step="${esc(field.step ?? 1)}" data-field="${esc(field.key)}" required></label>`
  }
  return `<label>${esc(field.label)}<input type="text" value="${esc(value)}" maxlength="${esc(field.maxLength || 200)}" data-field="${esc(field.key)}" required></label>`
}

function routineTrigger(routine) {
  const trigger = routine.trigger || {}
  if (trigger.type === 'daily') {
    const days = routine.days?.map((index) => week[index]).join(', ')
    return days ? `${trigger.time} · ${days}` : `${trigger.time} · Todos os dias`
  }
  if (trigger.type === 'voice') return `Voz · ${trigger.phrase}`
  if (trigger.type === 'shortcut') return `Atalho · ${trigger.shortcut}`
  return 'Manual'
}

function renderRoutine(routine) {
  return `<article class="panels-task">
    <div class="panels-row"><div><h3>${esc(routine.name)}</h3><small>${esc(routineTrigger(routine))} · ${routine.steps.length} ${routine.steps.length === 1 ? 'etapa' : 'etapas'}</small></div><span class="panels-chip" data-status="${routine.enabled ? 'ready' : ''}">${routine.enabled ? 'Ativa' : 'Desativada'}</span></div>
    <div class="panels-actions">
      ${button('Executar', { icon: 'run', style: 'primary', attrs: `data-routine-action="run" data-routine-id="${esc(routine.id)}"` })}
      ${button('Editar', { attrs: `data-routine-action="edit" data-routine-id="${esc(routine.id)}"` })}
      ${button('Remover', { icon: 'trash', style: 'ghost', attrs: `data-routine-action="delete" data-routine-id="${esc(routine.id)}"` })}
    </div>
  </article>`
}

export function mountAutomations(ctx) {
  ctx.view.innerHTML = [
    section('Minhas rotinas', '<div class="panels-grid fit" data-routines></div>', { icon: 'bolt', tools: button('Nova rotina', { icon: 'plus', style: 'primary', attrs: 'data-new-routine disabled' }) }),
    `<div data-builder hidden>${section('Editor de rotina', `<form class="panels-form" data-routine-form>
      <label>Nome<input name="name" required maxlength="100" placeholder="Modo gamer"></label>
      <div class="panels-form-inline"><label class="panels-grow">Ativação<select name="trigger">${Object.entries(triggers).map(([id, label]) => option(id, label)).join('')}</select></label><label class="panels-check"><input type="checkbox" name="enabled" checked> Ativada</label></div>
      <div data-trigger-fields></div>
      <ol class="panels-steps" data-steps></ol>
      <div class="panels-actions">${button('Adicionar etapa', { icon: 'plus', attrs: 'data-add-step' })}</div>
      <hr class="panels-horizontal">
      <div class="panels-actions">${button('Salvar rotina', { icon: 'save', style: 'primary', type: 'submit' })}${button('Fechar editor', { style: 'ghost', attrs: 'data-close-builder' })}</div>
    </form>`, { icon: 'bolt' })}</div>`,
  ].join('')
  let state = emptySnapshot
  let editId
  let games = []
  const list = ctx.one('[data-routines]')
  const builder = ctx.one('[data-builder]')
  const form = ctx.one('[data-routine-form]')
  const dynamic = ctx.one('[data-trigger-fields]')
  const steps = ctx.one('[data-steps]')

  function render() {
    if (!ctx.active) return
    list.innerHTML = state.routines.length ? state.routines.map(renderRoutine).join('') : empty('Nenhuma rotina salva', 'Combine ações para repetir suas tarefas do dia a dia.', 'bolt')
    ctx.one('[data-new-routine]').disabled = !state.actions.length
    if (state.emergencyStopped) {
      for (const control of list.querySelectorAll('[data-routine-action="run"]')) control.disabled = true
    }
  }

  function apply(data) {
    if (data?.routines) state = data
    render()
  }

  function setTrigger(selected = {}, days = []) {
    const type = form.elements.trigger.value
    if (type === 'daily') {
      dynamic.innerHTML = `<div class="panels-form"><label>Horário local<input type="time" name="triggerValue" value="${esc(selected.time || '09:00')}" required></label><fieldset class="panels-days"><legend>Dias da semana</legend><div class="panels-tags">${week.map((label, id) => `<label class="panels-check"><input type="checkbox" name="routineDay" value="${id}"${!days.length || days.includes(id) ? ' checked' : ''}> ${label}</label>`).join('')}</div></fieldset></div>`
    } else if (type === 'voice') {
      dynamic.innerHTML = `<label>Comando de voz<input name="triggerValue" value="${esc(selected.phrase)}" placeholder="modo gamer" maxlength="100" required></label>`
    } else if (type === 'shortcut') {
      dynamic.innerHTML = `<label>Atalho global<input name="triggerValue" value="${esc(selected.shortcut)}" placeholder="Ctrl+Shift+G" maxlength="60" required></label>`
    } else {
      dynamic.replaceChildren()
    }
  }

  function normalizeOrder() {
    Array.from(steps.children).forEach((item, index) => {
      item.querySelector('h3').textContent = `Etapa ${index + 1}`
      item.querySelector('[data-step-up]').disabled = index === 0
      item.querySelector('[data-step-down]').disabled = index === steps.children.length - 1
    })
  }

  function addStep(initial = {}) {
    const item = document.createElement('li')
    item.className = 'panels-step panels-form'
    item.innerHTML = `<div class="panels-form-inline"><h3 class="panels-grow">Etapa</h3><div class="panels-actions">
      ${button('Subir', { style: 'ghost', attrs: 'data-step-up' })}${button('Descer', { style: 'ghost', attrs: 'data-step-down' })}${button('Remover', { icon: 'trash', style: 'ghost', attrs: 'data-step-remove' })}
    </div></div>
    <label>Ação<select data-plan-action required>${option('', 'Escolha uma ação', initial.action)}${state.actions.map(({ id, label }) => option(id, label, initial.action)).join('')}</select></label>
    <div data-plan-fields class="panels-form"></div>
    <details${initial.fallback ? ' open' : ''}><summary>Alternativa em caso de falha</summary>
    <div class="panels-form panels-details"><label>Ação alternativa<select data-fallback-action>${option('', 'Nenhuma', initial.fallback?.action)}${state.actions.map(({ id, label }) => option(id, label, initial.fallback?.action)).join('')}</select></label><div data-fallback-fields class="panels-form"></div></div></details>`
    const action = item.querySelector('[data-plan-action]')
    const fallback = item.querySelector('[data-fallback-action]')
    const renderFields = (select, destination, values = {}) => {
      const descriptor = state.actions.find(({ id }) => id === select.value)
      destination.innerHTML = descriptor?.fields?.map((field) => actionField({ ...field, action: descriptor.id }, values[field.key], games)).join('') || ''
      if (descriptor?.description || descriptor?.approval === 'always') {
        const note = document.createElement('p')
        note.className = 'panels-note'
        note.textContent = [descriptor.description, descriptor.approval === 'always' ? 'Exige aprovação a cada tarefa.' : ''].filter(Boolean).join(' ')
        destination.append(note)
      }
    }
    const actionFields = item.querySelector('[data-plan-fields]')
    const fallbackFields = item.querySelector('[data-fallback-fields]')
    renderFields(action, actionFields, initial.payload)
    renderFields(fallback, fallbackFields, initial.fallback?.payload)
    action.addEventListener('change', () => renderFields(action, actionFields))
    fallback.addEventListener('change', () => renderFields(fallback, fallbackFields))
    item.querySelector('[data-step-up]').addEventListener('click', () => {
      if (item.previousElementSibling) steps.insertBefore(item, item.previousElementSibling)
      normalizeOrder()
    })
    item.querySelector('[data-step-down]').addEventListener('click', () => {
      if (item.nextElementSibling) steps.insertBefore(item.nextElementSibling, item)
      normalizeOrder()
    })
    item.querySelector('[data-step-remove]').addEventListener('click', () => {
      item.remove()
      normalizeOrder()
    })
    steps.append(item)
    normalizeOrder()
  }

  async function openEditor(routine = {}) {
    const result = await ctx.system('games:list').catch(() => null)
    if (!ctx.active) return
    games = result?.games || []
    editId = routine.id
    form.reset()
    form.elements.name.value = routine.name || ''
    form.elements.enabled.checked = routine.enabled ?? true
    form.elements.trigger.value = routine.trigger?.type || 'manual'
    setTrigger(routine.trigger, routine.days)
    steps.replaceChildren()
    for (const step of routine.steps || [{}]) addStep(step)
    builder.hidden = false
    form.elements.name.focus()
  }

  function selectStep(element, selector, fields) {
    const action = element.querySelector(selector).value
    if (!action) return undefined
    const definition = state.actions.find(({ id }) => id === action)
    const values = [...element.querySelectorAll(`${fields} [data-field]`)].map((field) => {
      const isNumber = definition?.fields?.find(({ key }) => key === field.dataset.field)?.type === 'number'
      return [field.dataset.field, isNumber ? Number(field.value) : field.value]
    })
    return { action, payload: Object.fromEntries(values) }
  }

  ctx.one('[data-new-routine]').addEventListener('click', (event) => ctx.perform(event.currentTarget, () => openEditor()))
  ctx.one('[data-close-builder]').addEventListener('click', () => { builder.hidden = true })
  ctx.one('[data-add-step]').addEventListener('click', () => addStep())
  form.elements.trigger.addEventListener('change', () => setTrigger())
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const type = form.elements.trigger.value
    const fieldName = { daily: 'time', voice: 'phrase', shortcut: 'shortcut' }[type]
    const trigger = { type }
    if (fieldName) trigger[fieldName] = form.elements.triggerValue.value.trim()
    const savedSteps = [...steps.children].map((element) => {
      const action = selectStep(element, '[data-plan-action]', '[data-plan-fields]')
      const fallback = selectStep(element, '[data-fallback-action]', '[data-fallback-fields]')
      return fallback ? { ...action, fallback } : action
    })
    if (!savedSteps.length) return ctx.status('Adicione pelo menos uma etapa à rotina.', 'error')
    const days = [...form.querySelectorAll('[name=routineDay]:checked')].map(({ value }) => Number(value))
    if (type === 'daily' && !days.length) return ctx.status('Selecione pelo menos um dia da semana.', 'error')
    void ctx.perform(form, async () => {
      const payload = { name: form.elements.name.value, enabled: form.elements.enabled.checked, trigger, steps: savedSteps }
      if (type === 'daily') payload.days = days
      if (editId) payload.id = editId
      apply(await ctx.invoke('routine:save', payload))
      if (ctx.active) builder.hidden = true
    }, 'Rotina salva.')
  })
  list.addEventListener('click', (event) => {
    const control = event.target.closest('[data-routine-action]')
    if (!control) return
    const id = control.dataset.routineId
    const action = control.dataset.routineAction
    if (action === 'edit') {
      const routine = state.routines.find((item) => item.id === id)
      if (routine) void ctx.perform(control, () => openEditor(routine))
      return
    }
    void ctx.perform(control, async () => {
      apply(await ctx.invoke(`routine:${action}`, { id }))
      if (action === 'run' && ctx.active) ctx.status('Rotina enviada à Central de atividades.')
    })
  })
  render()
  taskSnapshot(ctx, apply)
}
