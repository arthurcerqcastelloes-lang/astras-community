import './ui-voice-library.css';
import { escapeHtml as e, icon, makeOptions } from './ui-utils.js';

const genderOptions = [['feminine', 'Feminina'], ['masculine', 'Masculina'], ['neutral', 'Neutra']];
const genderLabels = Object.fromEntries([...genderOptions, ['female', 'Feminina'], ['male', 'Masculina']]);

function button(label, glyph, attributes = '') {
  return `<button type="button" class="button ghost" ${attributes}>${icon(glyph, 16)} ${e(label)}</button>`;
}

function entries(data, key) {
  return Array.isArray(data?.[key]) ? data[key].filter((item) => typeof item?.id === 'string') : [];
}

function localAudioUrl(input) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('Áudio indisponível.');
  const url = new URL(input, window.location.href);
  if (url.host !== window.location.host || url.protocol !== window.location.protocol || url.username || url.password) {
    throw new Error('A biblioteca reproduz arquivos de áudio locais.');
  }
  return url.href;
}

export function mountVoiceLibrary(host, context, { onChange, selectVoice, beforePlayback } = {}) {
  let live = true;
  let library;
  let mutating = false;
  let sampleRequest = 0;
  let playing = '';
  host.innerHTML = `
    <section class="card preference-card voice-library">
      <header><h2>Biblioteca de vozes</h2><p>Ouça amostras gravadas e configure modelos locais para a fala do A.S.T.R.A.S.</p></header>
      <div role="status" class="voice-library-feedback" data-voice-library-feedback hidden></div>
      ${context.native ? `<div class="voice-library-section">
        <div class="voice-library-heading"><div><h3>Amostras locais</h3><p>Amostras de áudio para comparar os estilos de voz.</p></div>
          ${button('Importar áudio', 'import', 'data-voice-import-sample')}</div>
        <div class="voice-player" data-voice-player hidden><p data-voice-player-title></p><audio controls preload="none" aria-label="Amostra de voz"></audio></div>
        <div data-voice-samples></div>
      </div>
      <div class="voice-library-section">
        <div class="voice-library-heading"><div><h3>Vozes locais Piper</h3><p>Escolha o executável do Piper e importe o modelo .onnx com seu arquivo .onnx.json.</p></div>
          ${button('Selecionar executável', 'folder', 'data-voice-piper')}</div>
        <p class="voice-piper-state" data-voice-piper-state></p>
        <form class="voice-model-form" data-voice-model-form>
          <label class="field"><span>Nome do modelo</span><input name="name" required maxlength="70" autocomplete="off" placeholder="Ex.: Voz PT-BR"></label>
          <label class="field"><span>Perfil da voz</span><select name="gender">${makeOptions(genderOptions, 'neutral')}</select></label>
          <button type="submit" class="button ghost" data-voice-import-model>${icon('import', 16)} Importar modelo</button>
        </form>
        <div data-voice-models></div>
      </div>` : '<p class="voice-library-empty">Abra o aplicativo Windows para ouvir as amostras e gerenciar os modelos Piper.</p>'}
    </section>`;
  if (!context.native) return { dispose() {}, stopPlayback() {} };

  const one = (query) => host.querySelector(query);
  const feedback = one('[data-voice-library-feedback]');
  const samples = one('[data-voice-samples]');
  const models = one('[data-voice-models]');
  const piperState = one('[data-voice-piper-state]');
  const player = one('[data-voice-player]');
  const audio = one('audio');
  const playerTitle = one('[data-voice-player-title]');
  const modelForm = one('[data-voice-model-form]');

  function status(message = '', danger = false) {
    if (!live) return;
    feedback.textContent = message;
    feedback.hidden = !message;
    feedback.dataset.danger = String(danger);
  }

  function stopPlayback() {
    sampleRequest += 1;
    playing = '';
    player.hidden = true;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }

  function render() {
    const sampleRows = entries(library, 'samples');
    const modelRows = entries(library, 'models');
    const available = library?.piperConfigured === true;
    const loading = !library;
    const unavailable = library === null;
    const statusText = (fallback) => unavailable ? 'Biblioteca indisponível.' : loading ? 'Carregando biblioteca…' : fallback;
    const empty = (msg) => `<p class="voice-library-empty">${statusText(msg)}</p>`;
    samples.innerHTML = sampleRows.length ? `<ul class="voice-library-list">${sampleRows.map((item) => `
      <li>
        <div><strong>${e(item.name)}</strong>${item.description ? `<small>${e(item.description)}</small>` : ''}</div>
        <span class="voice-library-actions">
          ${button('Ouvir', 'volume', `data-voice-sample="${e(item.id)}" aria-label="Ouvir ${e(item.name)}"`)}
          ${item.imported === true ? button('Remover', 'close', `data-voice-remove="${e(item.id)}" aria-label="Remover ${e(item.name)}"`) : ''}
        </span>
      </li>`).join('')}</ul>` : empty('Nenhuma amostra disponível.');
    models.innerHTML = modelRows.length ? `<ul class="voice-library-list">${modelRows.map((item) => `
      <li>
        <div><strong>${e(item.name)}</strong><small>${[item.locale, genderLabels[item.gender]].filter(Boolean).map(e).join(' · ')}</small></div>
        <span class="voice-library-actions">
          ${available ? button('Selecionar para fala', 'check', `data-voice-select-model="${e(item.id)}" aria-label="Selecionar para fala ${e(item.name)}"`) : ''}
          ${button('Remover', 'close', `data-voice-remove="${e(item.id)}" aria-label="Remover ${e(item.name)}"`)}
        </span>
      </li>`).join('')}</ul>` : empty('Nenhum modelo Piper importado.');
    piperState.textContent = loading ? statusText('') : available ? 'Executável do Piper selecionado.' : 'Selecione o executável para usar os modelos na fala.';
    one('[data-voice-piper]').innerHTML = `${icon('folder', 16)} ${available ? 'Trocar executável' : 'Selecionar executável'}`;
    host.querySelectorAll('[data-voice-import-sample], [data-voice-import-model], [data-voice-piper], [data-voice-remove]').forEach((control) => {
      control.disabled = mutating || (loading && !unavailable);
    });
  }

  async function mutate(action, payload, onSuccess) {
    if (mutating) return;
    mutating = true;
    render();
    status();
    try {
      const previous = library;
      const result = await context.api.invoke(`voices:${action}`, payload);
      if (!live) return;
      if (result && Array.isArray(result.samples) && Array.isArray(result.models)) {
        library = result;
        render();
        await onChange?.();
        if (live) onSuccess?.(previous, library);
      }
    } catch (error) { status(error.message, true); }
    finally {
      mutating = false;
      if (live) render();
    }
  }

  async function play(item) {
    const id = ++sampleRequest;
    status();
    try {
      await beforePlayback?.();
      const result = await context.api.invoke('voices:sample', { id: item.id });
      if (!live || id !== sampleRequest) return;
      audio.src = localAudioUrl(result?.url);
      playing = item.id;
      playerTitle.textContent = item.name;
      player.hidden = false;
      try { await audio.play(); }
      catch (error) {
        if (!live || id !== sampleRequest) return;
        if (error?.name === 'NotAllowedError') status('Use Reproduzir no player para ouvir a amostra.');
        else if (error?.name !== 'AbortError') status('O áudio não pôde ser reproduzido.', true);
      }
    } catch (error) {
      if (!live || id !== sampleRequest) return;
      status(error.message, true);
    }
  }

  host.addEventListener('click', (event) => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.matches('[data-voice-sample]')) {
      const item = entries(library, 'samples').find(({ id }) => id === target.dataset.voiceSample);
      if (item) void play(item);
    } else if (target.matches('[data-voice-import-sample]')) {
      void mutate('importSample');
    } else if (target.matches('[data-voice-piper]')) {
      void mutate('configurePiper');
    } else if (target.matches('[data-voice-remove]')) {
      const id = target.dataset.voiceRemove;
      const item = entries(library, 'models').find((row) => row.id === id) ||
        entries(library, 'samples').find((row) => row.id === id && row.imported === true);
      if (item && window.confirm(`Remover “${item.name}” da biblioteca?`)) {
        if (playing === id) stopPlayback();
        void mutate('remove', { id });
      }
    } else if (target.matches('[data-voice-select-model]')) {
      if (!library?.piperConfigured || !entries(library, 'models').some(({ id }) => id === target.dataset.voiceSelectModel)) return;
      if (selectVoice?.(target.dataset.voiceSelectModel)) status('Modelo selecionado. Salve as preferências em Voz e microfone.');
      else status('Atualize a lista de vozes antes de selecionar o modelo.', true);
    }
  });
  modelForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = modelForm.elements.name.value.trim();
    const gender = modelForm.elements.gender.value;
    if (!name || !Object.hasOwn(genderLabels, gender)) return;
    void mutate('importModel', { name, gender }, (old, updated) => {
      if (entries(updated, 'models').length > entries(old, 'models').length) modelForm.reset();
    });
  });
  render();
  void context.api.invoke('voices:library').then((result) => {
    if (!live) return;
    library = result;
    render();
  }).catch((error) => {
    if (!live) return;
    library = null;
    render();
    status(error.message, true);
  });
  return { stopPlayback, dispose() { live = false; stopPlayback(); } };
}
