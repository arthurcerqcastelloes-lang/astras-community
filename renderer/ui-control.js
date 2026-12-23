import './ui-control.css';
import { escapeHtml as e, icon, makeOptions, makeToggle } from './ui-utils.js';

const permissionModes = [
  ['manual', 'Manual', 'Aprova cada ação que o agente ou uma rotina solicita.', 'shield'],
  ['smart', 'Inteligente', 'Executa ações comuns autorizadas e pede aprovação para as demais.', 'spark'],
  ['autonomous', 'Autônomo', 'Executa sequências dentro das permissões concedidas e confirma ações sensíveis.', 'bolt'],
];

const capabilities = [
  ['Computador', [
    ['system:read', 'Consultar o sistema', 'Ler desempenho, processos e diagnósticos disponíveis.'],
    ['apps:open', 'Abrir aplicativos', 'Iniciar aplicativos conhecidos e atalhos autorizados.'],
    ['windows:control', 'Organizar janelas', 'Focar, minimizar, maximizar e organizar janelas.'],
    ['audio:control', 'Controlar áudio', 'Consultar ou ajustar o volume do Windows.'],
    ['games:open', 'Abrir jogos', 'Iniciar jogos da biblioteca.'],
    ['power:change', 'Alterar perfil de energia', 'Selecionar perfis de energia disponíveis no Windows.'],
  ]],
  ['Arquivos e programas', [
    ['files:read', 'Ler arquivos por agente ou rotina', 'Restringe a leitura às pastas autorizadas abaixo.'],
    ['files:write', 'Criar subpastas por agente ou rotina', 'Usa as pastas autorizadas para gravação.'],
    ['programs:read', 'Consultar programas', 'Listar as janelas abertas e identificar seus aplicativos.'],
    ['programs:control', 'Controlar programas', 'Ações em programas e páginas de configuração do Windows.'],
    ['vision:structure', 'Ler estrutura de janelas', 'Consultar elementos acessíveis pela API de acessibilidade do Windows.'],
  ]],
  ['Comunicação', [
    ['notifications', 'Enviar notificações locais', 'Exibir avisos do assistente neste computador.'],
    ['services:open', 'Abrir serviços', 'Abrir os serviços oferecidos na área de trabalho.'],
  ]],
];

const modes = new Set(permissionModes.map(([id]) => id));
const capabilityIds = new Set(capabilities.flatMap(([, items]) => items.map(([id]) => id)));
const accessOptions = [['read', 'Somente leitura'], ['write', 'Leitura e gravação']];

function frame(root, title, description) {
  root.innerHTML = `<div class="workspace control-page">
    <header class="page-heading"><div><h1>${e(title)}</h1><p>${e(description)}</p></div></header>
    <div class="control-status" role="status" aria-live="polite" hidden></div>
    <div class="control-content"></div>
  </div>`;
  const status = root.querySelector('.control-status');
  return {
    body: root.querySelector('.control-content'),
    feedback(message = '', danger = false) {
      status.textContent = message;
      status.hidden = !message;
      status.dataset.danger = String(danger);
    },
  };
}

function card(title, description, content, controls = '') {
  return `<section class="card control-card">
    <header><div><h2>${title}</h2>${description ? `<p>${description}</p>` : ''}</div>${controls}</header>
    ${content}
  </section>`;
}

function action(label, attrs, glyph, theme = 'ghost') {
  return `<button class="button ${theme}" type="button" ${attrs}>${glyph ? icon(glyph, 16) : ''}${e(label)}</button>`;
}

function empty(message) {
  return `<p class="control-empty">${e(message)}</p>`;
}

function permissionsPage(root, context) {
  const view = frame(root, 'Permissões', 'Escolha o que o A.S.T.R.A.S. pode acessar e como deve pedir sua aprovação.');
  let live = true;
  let pending = false;
  let current;
  let folderAccess = 'read';
  function render() {
    if (!current) return;
    const rows = Array.isArray(current.folders) ? current.folders : [];
    view.body.innerHTML = `
      ${card('Aprovação de ações', '', `<fieldset class="control-modes">
        <legend class="sr-only">Modo de aprovação</legend>
        ${permissionModes.map(([id, name, description, glyph]) => `<label class="control-mode">
          <input type="radio" name="approval-mode" value="${id}"${current.mode === id ? ' checked' : ''}>
          <span class="control-mode-body"><span class="section-icon">${icon(glyph, 17)}</span><strong>${name}</strong><small>${description}</small></span>
        </label>`).join('')}
      </fieldset>`)}
      ${card('Interrupção de emergência', 'Use Ctrl + Shift + F12 ou o botão na barra lateral para parar a execução.', `
        <div class="control-emergency" data-stopped="${Boolean(current.emergency)}">
          <div>${icon(current.emergency ? 'stop' : 'shield', 20)}<span>${current.emergency ? 'Execução de ações bloqueada' : 'Interrupção disponível'}</span></div>
          ${current.emergency ? action('Reativar ações', 'data-rearm', 'reset') : action('Interromper atividades', 'data-emergency', 'stop')}
        </div>`)}
      ${card('Capacidades', 'Ative somente os recursos que você pretende utilizar.', `<div class="capabilities-grid">
        ${capabilities.map(([title, groups]) => `<section><h3>${title}</h3>${groups.map(([id, label, description]) => makeToggle(id, label, current.capabilities?.[id], description)).join('')}</section>`).join('')}
      </div>`)}
      ${card('Pastas autorizadas', 'Uma pasta autorizada pode ser aberta no painel Arquivos e pastas. Agentes e rotinas também precisam da capacidade de leitura ou gravação correspondente.', `
        <div class="control-folder-tools">
          <label class="field"><span>Acesso da nova pasta</span><select data-folder-access>${makeOptions(accessOptions, folderAccess)}</select></label>
          ${action('Selecionar pasta', 'data-permission-folder', 'folder', 'primary')}
        </div>
        ${rows.length ? `<ul class="control-list">${rows.map((folder) => `<li>
          <div class="control-item-icon">${icon('folder', 17)}</div>
          <div class="control-item-copy"><strong>${e(folder.label || folder.path)}</strong><small>${e(folder.path)}</small></div>
          <span class="control-badge">${folder.access === 'write' ? 'Leitura e gravação' : 'Somente leitura'}</span>
          ${action('Revogar', `data-revoke-folder="${e(folder.id)}"`, 'close')}
        </li>`).join('')}</ul>` : empty('Nenhuma pasta autorizada.')}
      `, action('Abrir painel', 'data-route="filespace"', 'external'))}
      ${card('Captura de tela', 'A captura usa uma permissão separada em Visão computacional.', '', action('Ver configuração', 'data-route="vision"', 'eye'))}`;
    if (pending) setPending(true);
  }
  function accept(snapshot) {
    if (!live || !snapshot || typeof snapshot !== 'object' || !modes.has(snapshot.mode)) return false;
    current = snapshot;
    render();
    return true;
  }
  function setPending(value) {
    pending = value;
    view.body.setAttribute('aria-busy', String(value));
    view.body.querySelectorAll('button:not([data-route]), input, select').forEach((control) => {
      control.disabled = value;
    });
  }
  async function change(name, payload, message, focusKey = '') {
    if (!live || pending) return;
    setPending(true);
    view.feedback();
    try {
      const updated = await context.api.invoke(name, payload);
      if (live && !accept(updated)) accept(await context.api.invoke('permissions:get'));
      const matches = name === 'permissions:mode' ? current?.mode === payload.mode
        : name === 'permissions:capability' ? current?.capabilities?.[payload.id] === payload.enabled
          : name === 'permissions:rearm' ? current?.emergency === false : true;
      if (live && message && matches) view.feedback(message);
    } catch (error) {
      if (live) view.feedback(error.message, true);
    } finally {
      if (live) {
        pending = false;
        render();
        setPending(false);
        if (focusKey) {
          const inputs = view.body.querySelectorAll('input');
          Array.from(inputs).find((item) => item.name === focusKey || item.value === focusKey)?.focus();
        }
      }
    }
  }
  view.body.addEventListener('change', (event) => {
    const input = event.target;
    if (input.matches('[data-folder-access]')) {
      folderAccess = input.value;
    } else if (input.name === 'approval-mode' && modes.has(input.value)) {
      void change('permissions:mode', { mode: input.value }, 'Modo de aprovação atualizado.', input.value);
    } else if (input.type === 'checkbox' && capabilityIds.has(input.name)) {
      void change('permissions:capability', { id: input.name, enabled: input.checked }, 'Capacidade atualizada.', input.name);
    }
  });
  view.body.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.matches('[data-permission-folder]')) {
      void change('permissions:addFolder', { access: folderAccess });
    } else if (button.matches('[data-revoke-folder]')) {
      void change('permissions:removeFolder', { id: button.dataset.revokeFolder }, 'Acesso à pasta revogado.');
    } else if (button.matches('[data-rearm]')) {
      void change('permissions:rearm', {}, 'A execução de ações foi reativada.');
    }
  });
  const unsubscribe = context.api.on('permissions:update', (snapshot) => accept(snapshot));
  if (context.native) {
    view.body.innerHTML = empty('Lendo permissões do computador…');
    void context.api.invoke('permissions:get').then((value) => accept(value)).catch((error) => {
      if (!live) return;
      view.body.innerHTML = empty('As permissões estão indisponíveis.');
      view.feedback(error.message, true);
    });
  } else {
    view.body.innerHTML = empty('Abra o aplicativo Windows para configurar permissões deste computador.');
  }
  return () => {
    live = false;
    unsubscribe?.();
  };
}

export function mountControl(root, route, context) {
  if (route === 'permissions') return permissionsPage(root, context);
  return programsPage(root, context);
}

const windowsSections = [
  ['installed-apps', 'Aplicativos instalados', 'Gerencie aplicativos na lista oficial do Windows.', 'grid'],
  ['windows-update', 'Windows Update', 'Consulte atualizações no Windows.', 'reset'],
  ['default-apps', 'Aplicativos padrão', 'Escolha quais aplicativos abrem seus arquivos e links.', 'sliders'],
  ['about', 'Sobre o computador', 'Consulte informações do Windows e do dispositivo.', 'cpu'],
  ['store', 'Microsoft Store', 'Abra a loja para procurar e instalar aplicativos.', 'plug'],
  ['file-explorer', 'Explorador de Arquivos', 'Abra o Explorador do Windows.', 'folder'],
];

function plainSearch(text) {
  return String(text ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR');
}

function programsPage(root, context) {
  const view = frame(root, 'Programas', 'Consulte janelas abertas e acesse as configurações de aplicativos do Windows.');
  let live = true;
  let programs = [];
  let supported = true;
  let busy = false;
  let canRead;
  let canManage;
  let canInspect;
  let permissionEpoch = 0;
  if (!context.native) {
    view.body.innerHTML = empty('Abra o aplicativo Windows para consultar ou controlar programas deste computador.');
    return () => {};
  }

  view.body.innerHTML = `
    ${card('Janelas abertas', 'Atualize a lista depois de abrir ou fechar uma janela.', `
      <div class="program-controls"><label class="field"><span>Filtrar por janela ou programa</span><input type="search" data-program-search maxlength="100" autocomplete="off" placeholder="Buscar janelas"></label>
      ${action('Atualizar janelas', 'data-program-refresh', 'reset')}</div>
      <div data-program-list aria-live="polite"></div>
    `, action('Permissões', 'data-route="permissions"', 'shield'))}
    ${card('Configurações do Windows', 'Abra páginas oficiais para gerenciar programas e atualizações.', `
      <ul class="control-list">${windowsSections.map(([id, title, description, glyph]) => `<li>
        <div class="control-item-icon">${icon(glyph, 17)}</div>
        <div class="control-item-copy"><strong>${title}</strong><small>${description}</small></div>
        ${action('Abrir', `data-windows-section="${id}" aria-label="Abrir ${e(title)}"`, 'external')}
      </li>`).join('')}</ul>`)}
    <div data-local-preview></div>
    <dialog class="card program-dialog" data-program-dialog aria-labelledby="program-inspection-title">
      <header class="program-dialog-head"><h2 id="program-inspection-title">Estrutura da janela</h2>
        <form method="dialog"><button class="icon-button" type="submit" aria-label="Fechar estrutura">${icon('close', 19)}</button></form>
      </header><div data-program-structure></div>
    </dialog>`;
  const list = view.body.querySelector('[data-program-list]');
  const search = view.body.querySelector('[data-program-search]');
  const dialog = view.body.querySelector('[data-program-dialog]');
  const readStructure = view.body.querySelector('[data-program-structure]');

  function renderList() {
    if (!supported) {
      list.innerHTML = empty('A consulta de programas requer Windows.');
      return;
    }
    if (canRead === false) {
      list.innerHTML = empty('Abra Permissões para habilitar a consulta de programas ou reativar as ações interrompidas.');
      return;
    }
    const query = plainSearch(search.value.trim());
    const matching = programs.filter((program) => plainSearch(`${program.title} ${program.app}`).includes(query));
    if (!matching.length) {
      list.innerHTML = empty(query ? 'Nenhuma janela corresponde à busca.' : 'Nenhuma janela de aplicativo disponível.');
      return;
    }
    list.innerHTML = `<ul class="control-list">${matching.map((program) => {
      const status = { normal: 'Aberta', minimized: 'Minimizada', maximized: 'Maximizada', notResponding: 'Sem resposta' }[program.status] || '';
      return `<li>
        <div class="control-item-icon">${icon('monitor', 17)}</div>
        <div class="control-item-copy"><strong>${e(program.title || program.app)}</strong>${program.app ? `<small>${e(program.app)}</small>` : ''}</div>
        ${status ? `<span class="control-badge">${status}</span>` : ''}
        <div class="program-actions">
          ${program.canInspect && canInspect !== false ? action('Inspecionar', `data-program-inspect="${e(program.id)}" aria-label="Inspecionar ${e(program.title || program.app)}"`, 'eye') : ''}
          ${program.canClose && canManage !== false ? action('Fechar janela', `data-program-close="${e(program.id)}" aria-label="Fechar janela ${e(program.title || program.app)}"`, 'close') : ''}
        </div>
      </li>`;
    }).join('')}</ul>`;
  }

  function updateButtons() {
    view.body.querySelectorAll('[data-windows-section]').forEach((button) => {
      button.disabled = busy || !supported || canManage === false;
    });
    view.body.querySelectorAll('[data-program-refresh], [data-program-close], [data-program-inspect]').forEach((button) => {
      button.disabled = busy;
    });
  }

  async function fetchPrograms() {
    const epoch = permissionEpoch;
    const result = await context.api.invoke('system:programs:list');
    if (!live || epoch !== permissionEpoch || canRead === false) return;
    supported = result?.supported !== false;
    programs = Array.isArray(result?.programs) ? result.programs.filter((program) => typeof program.id === 'string') : [];
    renderList();
  }

  async function run(operation) {
    if (!live || busy) return;
    busy = true;
    updateButtons();
    view.feedback();
    try {
      await operation();
    } catch (error) {
      if (live) view.feedback(error.message, true);
    } finally {
      busy = false;
      if (live) updateButtons();
    }
  }

  function syncPermissions(snapshot) {
    if (!live || !snapshot?.capabilities) return;
    const read = !snapshot.emergency && snapshot.capabilities['programs:read'] === true;
    const inspect = read && snapshot.capabilities['vision:structure'] === true;
    if (canRead !== read || canInspect !== inspect) permissionEpoch += 1;
    canRead = read;
    canManage = !snapshot.emergency && snapshot.capabilities['programs:control'] === true;
    canInspect = inspect;
    if (!canInspect) {
      if (dialog.open) dialog.close();
      readStructure.replaceChildren();
    }
    if (!canRead) programs = [];
    renderList();
    updateButtons();
  }

  search.addEventListener('input', () => {
    renderList();
    updateButtons();
  });
  view.body.addEventListener('click', (event) => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.matches('[data-program-refresh]')) {
      void run(fetchPrograms);
    } else if (target.matches('[data-windows-section]')) {
      const section = target.dataset.windowsSection;
      if (!windowsSections.some(([id]) => id === section)) return;
      void run(async () => {
        const result = await context.api.invoke('system:programs:settings', { section });
        if (live && result?.ok) view.feedback('Página do Windows aberta.');
      });
    } else if (target.matches('[data-program-close]')) {
      const id = target.dataset.programClose;
      if (!programs.some((program) => program.id === id && program.canClose)) return;
      void run(async () => {
        const result = await context.api.invoke('system:programs:close', { id });
        if (!live || !result?.ok) return;
        await fetchPrograms();
        if (live) view.feedback('Solicitação de fechamento enviada ao Windows.');
      });
    } else if (target.matches('[data-program-inspect]')) {
      const id = target.dataset.programInspect;
      if (!programs.some((program) => program.id === id && program.canInspect)) return;
      void run(async () => {
        const epoch = permissionEpoch;
        const result = await context.api.invoke('system:programs:inspect', { id });
        if (!live || !result || epoch !== permissionEpoch || canInspect === false) return;
        const structure = Array.isArray(result.structure) ? result.structure : [];
        readStructure.innerHTML = `<dl class="control-details"><div><dt>Janela</dt><dd>${e(result.title)}</dd></div><div><dt>Aplicativo</dt><dd>${e(result.app)}</dd></div></dl>
          ${structure.length ? `<ul class="program-inspect-list">${structure.map((entry) => {
            const depth = Math.min(6, Math.max(0, Number(entry.depth) || 0));
            return `<li style="margin-inline-start:${depth * 9}px"><strong>${e(entry.role)}</strong></li>`;
          }).join('')}</ul>` : empty('Nenhum elemento de acessibilidade foi encontrado.')}
          ${result.truncated ? empty('A janela tem mais elementos do que o limite da inspeção.') : ''}`;
        dialog.showModal();
      });
    }
  });
  const unsubscribe = context.api.on('permissions:update', syncPermissions);
  const cleanupPreview = mountLocalPreview(view.body.querySelector('[data-local-preview]'), context);
  list.innerHTML = empty('Consultando janelas abertas…');
  void run(async () => {
    try { syncPermissions(await context.api.invoke('permissions:get')); }
    catch { /* Main validates permissions before every program operation. */ }
    try { await fetchPrograms(); }
    catch (error) {
      if (live) list.innerHTML = empty('A consulta de programas está indisponível. Revise as permissões e atualize a lista.');
      throw error;
    }
  });
  return () => {
    live = false;
    unsubscribe?.();
    cleanupPreview();
  };
}

function mountLocalPreview(host, context) {
  host.innerHTML = card('Prévia ao vivo', 'A prévia é local e atualiza enquanto este painel está visível.', `
    <div class="program-controls">
      <label class="field"><span>Janela ou monitor</span><select data-local-source disabled><option value="">Atualize a lista de fontes</option></select></label>
      ${action('Listar fontes', 'data-preview-sources', 'reset')}
      ${action('Iniciar prévia', 'data-preview-start disabled', 'eye', 'primary')}
    </div>
    <p class="control-empty" data-preview-feedback role="status"></p>
    <figure class="control-live-preview" hidden><img data-live-frame alt="Prévia da fonte selecionada"></figure>
  `, action('Configurar captura', 'data-route="vision"', 'sliders'));
  const source = host.querySelector('[data-local-source]');
  const list = host.querySelector('[data-preview-sources]');
  const toggle = host.querySelector('[data-preview-start]');
  const feedback = host.querySelector('[data-preview-feedback]');
  const frame = host.querySelector('figure');
  const image = host.querySelector('[data-live-frame]');
  let live = true;
  let sources = new Set();
  let running = false;
  let halted = false;
  let captureInProgress = false;
  let generation = 0;
  let timer;

  function clearFrame() {
    clearTimeout(timer);
    image.removeAttribute('src');
    frame.hidden = true;
  }

  function stop(message = '') {
    generation += 1;
    running = false;
    clearFrame();
    feedback.textContent = message;
    toggle.innerHTML = `${icon('eye', 16)}Iniciar prévia`;
    toggle.disabled = halted || !sources.has(source.value);
  }

  function schedule(delay) {
    if (!live || !running || document.hidden || captureInProgress) return;
    clearTimeout(timer);
    timer = setTimeout(refreshFrame, delay);
  }

  async function refreshFrame() {
    if (!live || !running || document.hidden || captureInProgress) return;
    const selected = source.value;
    if (!sources.has(selected)) return stop('Selecione uma fonte para continuar.');
    const epoch = generation;
    captureInProgress = true;
    try {
      const result = await context.api.invoke('vision:capture', { id: selected });
      if (!live || generation !== epoch || document.hidden) return;
      if (!/^data:image\/(png|jpeg|webp);base64,/u.test(result?.dataUrl || '')) throw new Error('A fonte deixou de fornecer uma imagem.');
      image.src = result.dataUrl;
      image.alt = result.name ? `Prévia de ${result.name}` : 'Prévia da fonte selecionada';
      frame.hidden = false;
      feedback.textContent = '';
    } catch (error) {
      if (live && generation === epoch) stop(error.message);
    } finally {
      captureInProgress = false;
      schedule(2500);
    }
  }

  source.addEventListener('change', () => stop());
  list.addEventListener('click', async () => {
    const prior = source.value;
    stop('Buscando fontes…');
    list.disabled = true;
    source.disabled = true;
    toggle.disabled = true;
    try {
      const result = await context.api.invoke('vision:sources');
      if (!live) return;
      const rows = Array.isArray(result) ? result : result?.sources ?? [];
      sources = new Set(rows.filter((row) => typeof row.id === 'string').map((row) => row.id));
      source.innerHTML = `<option value="">Selecione uma fonte</option>${rows.filter((row) => sources.has(row.id)).map(({ id, name }) => `<option value="${e(id)}">${e(name)}</option>`).join('')}`;
      if (sources.has(prior)) source.value = prior;
      stop(sources.size ? '' : 'Nenhuma fonte permitida está disponível.');
    } catch (error) {
      if (!live) return;
      sources.clear();
      source.innerHTML = '<option value="">Atualize a lista de fontes</option>';
      stop(error.message);
    } finally {
      if (live) {
        list.disabled = false;
        source.disabled = !sources.size;
      }
    }
  });
  toggle.addEventListener('click', () => {
    if (running) return stop();
    if (halted || !sources.has(source.value)) return;
    running = true;
    toggle.innerHTML = `${icon('stop', 16)}Parar prévia`;
    feedback.textContent = 'Iniciando prévia…';
    schedule(0);
  });
  const unsubscribe = context.api.on('settings:update', (settings) => {
    if (settings?.screenCapture === false) {
      sources.clear();
      source.disabled = true;
      source.innerHTML = '<option value="">Captura desativada</option>';
      stop('Ative a captura em Visão computacional.');
    }
  });
  function syncEmergency(settings) {
    if (!live || typeof settings?.emergency !== 'boolean') return;
    if (settings.emergency === halted) return;
    halted = settings.emergency;
    stop(halted ? 'Prévia pausada pela interrupção de emergência.' : '');
  }
  const unlistenPermissions = context.api.on('permissions:update', syncEmergency);
  void context.api.invoke('permissions:get').then(syncEmergency).catch(() => {});
  function visibilityChanged() {
    if (document.hidden) {
      generation += 1;
      clearFrame();
    } else {
      schedule(0);
    }
  }
  document.addEventListener('visibilitychange', visibilityChanged);
  return () => {
    live = false;
    stop();
    unsubscribe?.();
    unlistenPermissions?.();
    document.removeEventListener('visibilitychange', visibilityChanged);
  };
}
