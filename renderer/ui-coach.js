import './ui-coach.css';
import { displayTime, escapeHtml as e, icon, makeToggle } from './ui-utils.js';

const initial = { status: 'idle', history: [], reminders: [], busy: false };
const states = { idle: 'Sem sessão ativa', watching: 'Acompanhando', paused: 'Em pausa' };

function card(title, description, content, tools = '') {
  return `<section class="card coach-card"><header class="coach-card-head">
    <div><h2>${e(title)}</h2>${description ? `<p>${e(description)}</p>` : ''}</div>
    ${tools}</header>${content}</section>`;
}

function button(label, attrs, glyph, primary = false) {
  return `<button type="button" class="button ${primary ? 'primary' : 'ghost'}" ${attrs}>${icon(glyph, 16)} ${e(label)}</button>`;
}

function timestamp(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(+date) ? '' : displayTime(date);
}

function dueTime(value) {
  const date = new Date(value);
  return Number.isNaN(+date) ? '' : new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(date);
}

export function mountCoach(root, context) {
  let live = true;
  let snapshot = initial;
  let provider;
  let sources = new Set();
  let revision = 0;
  let sessionAction = '';
  let sampling = false;
  let listingSources = false;
  let scheduling = false;
  let clearing = false;
  const canceling = new Set();

  root.innerHTML = `<div class="workspace coach-page">
    <header class="page-heading">
      <div><h1>Coach de tela</h1><p>Receba orientações sobre a janela escolhida enquanto você trabalha.</p></div>
      <div class="heading-actions">${button('Atividades', 'data-route="activity"', 'activity')}${button('Permissões', 'data-route="permissions"', 'shield')}</div>
    </header>
    <div class="coach-alert" data-coach-feedback role="status" aria-live="polite" hidden></div>
    ${context.native ? `<div class="coach-layout">
      <div class="coach-column">
        ${card('Sessão de orientação', '', `
          <div class="coach-session" data-coach-session aria-live="polite"></div>
          <form class="coach-form" data-coach-start-form>
            <div data-coach-provider class="coach-provider" aria-live="polite"></div>
            <div class="coach-source-line">
              <label class="field"><span>Janela para acompanhar</span><select data-coach-source name="source" required disabled><option value="">Liste as janelas disponíveis</option></select></label>
              ${button('Listar janelas', 'data-coach-sources', 'reset')}
            </div>
            <label class="field"><span>Objetivo da sessão</span><textarea name="goal" rows="3" required maxlength="300" placeholder="Ex.: ajude-me a entender os erros enquanto organizo esta planilha."></textarea></label>
            <label class="field coach-interval"><span>Intervalo entre análises (segundos)</span><input name="interval" type="number" required min="20" max="180" step="1" value="45"></label>
            ${makeToggle('notifications', 'Exibir dicas nas notificações do Windows', false, 'Os avisos aparecem somente neste computador.')}
            <div class="form-actions">
              ${button('Configurar captura', 'data-route="vision"', 'sliders')}
              <button class="button primary" type="submit" data-coach-start disabled>${icon('eye', 17)} Iniciar sessão</button>
            </div>
          </form>
        `)}
        ${card('Lembretes locais', 'Agende um aviso do Windows para quando estiver trabalhando em outra janela.', `
          <form class="coach-form" data-reminder-form>
            <label class="field"><span>Mensagem</span><input name="text" required maxlength="200" placeholder="Ex.: revisar as alterações da planilha" autocomplete="off"></label>
            <div class="coach-source-line">
              <label class="field coach-interval"><span>Avisar em (minutos)</span><input name="minutes" type="number" required min="1" max="1440" step="1" value="5"></label>
              <button class="button primary" type="submit" data-reminder-submit>${icon('clock', 16)} Agendar</button>
              <button class="button ghost" type="submit" value="now" data-reminder-submit formnovalidate>${icon('activity', 16)} Exibir agora</button>
            </div>
          </form>
          <div data-coach-reminders aria-live="polite"></div>
        `)}
      </div>
      <div class="coach-column">
        ${card('Dicas da sessão', 'As dicas ficam na memória durante esta execução do aplicativo.', `
          <div class="coach-tips" data-coach-history aria-live="polite"></div>
        `, button('Limpar dicas', 'data-coach-clear disabled', 'reset'))}
      </div>
    </div>` : card('Coach de tela', 'As sessões e os lembretes rodam no aplicativo Windows.', '')}
  </div>`;
  if (!context.native) return () => {};

  const one = (selector) => root.querySelector(selector);
  const feedback = one('[data-coach-feedback]');
  const session = one('[data-coach-session]');
  const startForm = one('[data-coach-start-form]');
  const source = one('[data-coach-source]');
  const refresh = one('[data-coach-sources]');
  const start = one('[data-coach-start]');
  const providerBox = one('[data-coach-provider]');
  const reminderForm = one('[data-reminder-form]');
  const reminderButtons = root.querySelectorAll('[data-reminder-submit]');
  const remindersHost = one('[data-coach-reminders]');
  const history = one('[data-coach-history]');
  const clear = one('[data-coach-clear]');

  function status(message = '', danger = false) {
    if (!live) return;
    feedback.textContent = message;
    feedback.hidden = !message;
    feedback.dataset.danger = String(danger);
  }

  function renderProvider() {
    if (!provider) {
      providerBox.textContent = 'Consultando o provedor configurado…';
      return;
    }
    if (!provider.configured) {
      providerBox.innerHTML = `<span>Configure um provedor de IA com suporte a imagens para iniciar.</span>${button('Configurar IA', 'data-coach-settings', 'plug')}`;
      return;
    }
    const identity = [provider.name, provider.model].filter(Boolean).join(' · ');
    const description = provider.remote
      ? 'Após sua aprovação, as capturas da janela escolhida serão enviadas a este provedor durante a sessão.'
      : 'A análise usa o provedor local configurado neste computador.';
    providerBox.innerHTML = `<div><strong>${e(identity || 'Provedor configurado')}</strong><p>${description}</p></div>
      ${button('Alterar provedor', 'data-coach-settings', 'settings')}
      ${provider.remote ? makeToggle('allowRemote', 'Autorizar o envio das capturas nesta sessão', false) : ''}`;
  }

  function remoteApproved() {
    return providerBox.querySelector('[name=allowRemote]')?.checked === true;
  }

  function renderSession() {
    const active = snapshot.status !== 'idle';
    const busy = sampling || snapshot.busy;
    const next = snapshot.status === 'watching' ? timestamp(snapshot.nextAt) : '';
    session.innerHTML = `
      <div class="coach-session-state" data-session-state="${snapshot.status}">
        <span class="section-icon">${icon(snapshot.status === 'paused' ? 'clock' : 'eye', 18)}</span>
        <div><strong>${states[snapshot.status]}</strong>
          ${active ? `<p>${e(snapshot.sourceName)}${next ? ` · Próxima análise às ${e(next)}` : ''}</p>` : '<p>Selecione uma janela e defina um objetivo para iniciar.</p>'}
        </div>
      </div>
      ${active ? `<div class="coach-session-meta">
        <strong>Objetivo</strong><p>${e(snapshot.goal)}</p>
        ${snapshot.provider ? `<small>Provedor ${e(typeof snapshot.provider === 'string' ? snapshot.provider : snapshot.provider.name || snapshot.provider.id)}</small>` : ''}
        <small>Intervalo de ${e(snapshot.interval)} s${snapshot.notifications ? ' · Notificações ligadas' : ''}</small>
      </div>
      <div class="coach-session-actions">
        ${button(busy ? 'Analisando…' : 'Analisar agora', `data-coach-action="analyze"${busy || sessionAction || snapshot.status === 'paused' ? ' disabled' : ''}`, 'spark', true)}
        ${snapshot.status === 'paused'
          ? button('Retomar', `data-coach-action="resume"${sessionAction ? ' disabled' : ''}`, 'arrow')
          : button('Pausar', `data-coach-action="pause"${sessionAction ? ' disabled' : ''}`, 'stop')}
        ${button('Encerrar sessão', `data-coach-action="stop"${sessionAction ? ' disabled' : ''}`, 'close')}
      </div>` : ''}
      ${snapshot.error ? `<p class="coach-session-error" role="status">${e(snapshot.error)}</p>` : ''}`;
    startForm.hidden = active;
    start.disabled = Boolean(active || sessionAction || !provider?.configured || (provider.remote && !remoteApproved()) || !sources.has(source.value));
    refresh.disabled = listingSources || Boolean(sessionAction);
  }

  function renderHistory() {
    const tips = Array.isArray(snapshot.history) ? [...snapshot.history] : [];
    tips.sort((a, b) => new Date(b.at) - new Date(a.at));
    clear.disabled = clearing || !tips.length;
    history.innerHTML = tips.length ? tips.map((tip) => `
      <article class="coach-tip"><header><span class="section-icon">${icon('spark', 16)}</span><strong>A.S.T.R.A.S.</strong>${timestamp(tip.at) ? `<time>${timestamp(tip.at)}</time>` : ''}</header>
      <p>${e(tip.text)}</p></article>`).join('') : `<div class="coach-empty">
        <span class="section-icon">${icon('chat', 20)}</span><p>Nenhuma dica nesta execução.</p></div>`;
  }

  function renderReminders() {
    const reminders = Array.isArray(snapshot.reminders) ? [...snapshot.reminders] : [];
    reminders.sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));
    reminderButtons.forEach((button) => { button.disabled = scheduling; });
    remindersHost.innerHTML = reminders.length ? `<ul class="coach-reminder-list">${reminders.map((item) => `
      <li><div><strong>${e(item.text)}</strong><small>${e(dueTime(item.dueAt) || 'Agendado')}</small></div>
      ${button('Cancelar', `data-reminder-cancel="${e(item.id)}" aria-label="Cancelar lembrete ${e(item.text)}"${canceling.has(item.id) ? ' disabled' : ''}`, 'close')}</li>`).join('')}</ul>` : '';
  }

  function accept(result) {
    if (!live || !result || !Object.hasOwn(states, result.status)) return;
    snapshot = result;
    renderSession();
    renderHistory();
    renderReminders();
  }

  async function invoke(action, payload) {
    const checkpoint = revision;
    const result = await context.api.invoke(`coach:${action}`, payload);
    if (checkpoint === revision) accept(result);
    return result;
  }

  async function loadProvider() {
    try { provider = await context.api.invoke('coach:provider'); }
    catch (error) {
      if (!live) return;
      provider = { configured: false };
      status(error.message, true);
    }
    if (live) {
      renderProvider();
      renderSession();
    }
  }

  async function listSources() {
    if (listingSources) return;
    listingSources = true;
    renderSession();
    source.disabled = true;
    status();
    const prior = source.value;
    try {
      const result = await context.api.invoke('coach:sources');
      if (!live) return;
      const windows = Array.isArray(result) ? result.filter((item) => typeof item.id === 'string') : [];
      sources = new Set(windows.map(({ id }) => id));
      source.innerHTML = `<option value="">${windows.length ? 'Selecione uma janela' : 'Nenhuma janela disponível'}</option>${windows.map(({ id, name }) => `<option value="${e(id)}">${e(name)}</option>`).join('')}`;
      if (sources.has(prior)) source.value = prior;
      if (!windows.length) status('Nenhuma janela permitida foi encontrada.');
    } catch (error) {
      if (!live) return;
      sources.clear();
      source.innerHTML = '<option value="">Liste as janelas disponíveis</option>';
      status(error.message, true);
    } finally {
      listingSources = false;
      if (live) {
        source.disabled = !sources.size;
        renderSession();
      }
    }
  }

  source.addEventListener('change', renderSession);
  refresh.addEventListener('click', () => void listSources());
  startForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const goal = startForm.elements.goal.value.trim();
    const interval = Number(startForm.elements.interval.value);
    const allowRemote = remoteApproved();
    if (!goal || !sources.has(source.value) || sessionAction || !provider?.configured || (provider.remote && !allowRemote)) return;
    status();
    sessionAction = 'start';
    renderSession();
    try {
      const result = await invoke('start', { sourceId: source.value, goal, interval, allowRemote, notifications: startForm.elements.notifications.checked });
      if (result?.status === 'watching') {
        const consent = providerBox.querySelector('[name=allowRemote]');
        if (consent) consent.checked = false;
        status('Sessão iniciada.');
      }
    } catch (error) { status(error.message, true); }
    finally {
      sessionAction = '';
      if (live) renderSession();
    }
  });
  session.addEventListener('click', async (event) => {
    const next = event.target.closest('[data-coach-action]')?.dataset.coachAction;
    if (!next || sessionAction || !['analyze', 'pause', 'resume', 'stop'].includes(next)) return;
    if (next === 'analyze' && (sampling || snapshot.busy)) return;
    if (next === 'analyze') sampling = true;
    else sessionAction = next;
    status();
    renderSession();
    try {
      await invoke(next);
      if (next === 'stop') status('Sessão encerrada.');
    } catch (error) { status(error.message, true); }
    finally {
      if (next === 'analyze') sampling = false;
      else sessionAction = '';
      if (live) renderSession();
    }
  });
  clear.addEventListener('click', async () => {
    if (clearing || !window.confirm('Limpar as dicas desta execução?')) return;
    clearing = true;
    renderHistory();
    try {
      await invoke('clear');
      status('Dicas removidas.');
    } catch (error) { status(error.message, true); }
    finally {
      clearing = false;
      if (live) renderHistory();
    }
  });
  reminderForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = reminderForm.elements.text.value.trim();
    const minutes = Number(reminderForm.elements.minutes.value);
    const immediate = event.submitter?.value === 'now';
    if (!text) {
      reminderForm.elements.text.reportValidity();
      return;
    }
    if (scheduling) return;
    scheduling = true;
    renderReminders();
    status();
    try {
      if (immediate) await invoke('message', { text });
      else await invoke('reminder', { text, minutes });
      if (reminderForm.elements.text.value.trim() === text) reminderForm.elements.text.value = '';
      status(immediate ? 'Mensagem registrada no Coach.' : 'Lembrete agendado.');
    } catch (error) { status(error.message, true); }
    finally {
      scheduling = false;
      if (live) renderReminders();
    }
  });
  remindersHost.addEventListener('click', async (event) => {
    const id = event.target.closest('[data-reminder-cancel]')?.dataset.reminderCancel;
    if (!id || canceling.has(id) || !snapshot.reminders?.some((item) => item.id === id)) return;
    canceling.add(id);
    renderReminders();
    try {
      await invoke('cancelReminder', { id });
      status('Lembrete cancelado.');
    } catch (error) { status(error.message, true); }
    finally {
      canceling.delete(id);
      if (live) renderReminders();
    }
  });
  providerBox.addEventListener('click', (event) => {
    if (event.target.closest('[data-coach-settings]')) context.go('settings', { settingsTab: 'ai', refresh: true });
  });
  providerBox.addEventListener('change', renderSession);
  const subscriptions = [
    context.api.on('coach:update', (next) => {
      revision += 1;
      accept(next);
    }),
    context.api.on('settings:update', (settings) => {
      if (!live) return;
      if (settings?.screenCapture === false) {
        sources.clear();
        source.value = '';
        source.disabled = true;
        renderSession();
      }
      void loadProvider();
    }),
  ];
  renderProvider();
  accept(initial);
  void loadProvider();
  void invoke('status').catch((error) => status(error.message, true));
  return () => {
    live = false;
    subscriptions.forEach((unsubscribe) => unsubscribe?.());
  };
}
