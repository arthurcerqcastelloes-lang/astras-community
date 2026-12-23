const { createHash, randomUUID } = require('node:crypto');

const DEFAULT_INTERVAL = 45;
const HISTORY_LIMIT = 50;
const MAX_FRAME_LENGTH = 16_000_000;
const SAMPLE_LIMIT_MS = 90_000;
const CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\p{Cf}]/gu;

function formatText(value, maximum) {
  return typeof value === 'string' ? value.replace(CONTROLS, '').trim().slice(0, maximum) : '';
}

function preferences(input) {
  const sourceId = formatText(input.sourceId, 180);
  if (!sourceId || sourceId !== input.sourceId) throw new Error('Escolha a janela que o Coach vai acompanhar.');
  const goal = formatText(input.goal, 300);
  if (!goal || input.goal.length > 300) throw new Error('Descreva o que o Coach deve acompanhar em até 300 caracteres.');
  const interval = input.interval ?? DEFAULT_INTERVAL;
  if (!Number.isInteger(interval) || interval < 20 || interval > 180) {
    throw new Error('Use um intervalo entre 20 e 180 segundos.');
  }
  return { sourceId, goal, interval, notifications: input.notifications === true, allowRemote: input.allowRemote === true };
}

function normalizedAdvice(text) {
  return text.normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function repeatedAdvice(text, recent) {
  const normalized = normalizedAdvice(text);
  if (!normalized || recent.includes(normalized)) return true;
  const words = new Set(normalized.split(' '));
  if (words.size < 9) return false;
  const numbers = normalized.match(/\p{N}+/gu)?.join(' ') ?? '';
  return recent.some((entry) => {
    if ((entry.match(/\p{N}+/gu)?.join(' ') ?? '') !== numbers) return false;
    const other = new Set(entry.split(' '));
    let shared = 0;
    for (const word of other) if (words.has(word)) shared += 1;
    return shared / (words.size + other.size - shared) >= 0.86;
  });
}

function abortError(message) {
  return Object.assign(new Error(message), { code: 'COACH_ABORTED' });
}

function abortable(signal, run) {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve().then(() => {
      signal.throwIfAborted();
      return run();
    }).then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

function createCoach({
  capture, analyze, notify, onUpdate = () => {}, assertActive = () => {}, prepare,
  clock = { now: Date.now, setTimeout, clearTimeout },
}) {
  let session = null;
  let phase = 'idle';
  let history = [];
  let recent = [];
  let lastFrame;
  let error;
  let preparing;
  let active;
  let timer;
  let nextAt;
  let disposed = false;

  function snapshot() {
    return {
      status: phase,
      sourceName: session?.sourceName ?? '',
      provider: session?.provider ?? '',
      remote: session?.remote === true,
      goal: session?.goal ?? '',
      interval: session?.interval ?? DEFAULT_INTERVAL,
      notifications: session?.notifications === true,
      busy: Boolean(active || preparing),
      nextAt,
      history: history.map((tip) => ({ ...tip })),
      ...(error && { error }),
    };
  }

  function publish() {
    if (!disposed) onUpdate(snapshot());
  }

  function clearSchedule() {
    if (timer != null) clock.clearTimeout(timer);
    timer = undefined;
    nextAt = undefined;
  }

  function schedule() {
    clearSchedule();
    if (phase !== 'watching' || !session || active || disposed) return;
    const delay = session.interval * 1000;
    nextAt = new Date(clock.now() + delay).toISOString();
    timer = clock.setTimeout(() => {
      timer = undefined;
      nextAt = undefined;
      void sample(false);
    }, delay);
    timer?.unref?.();
  }

  function cancelSample(reason) {
    const pending = active;
    active = undefined;
    pending?.controller.abort(abortError(reason));
  }

  function stop(reason) {
    clearSchedule();
    cancelSample('A análise foi interrompida.');
    const setup = preparing;
    preparing = undefined;
    setup?.abort(abortError('A configuração do Coach foi interrompida.'));
    phase = 'idle';
    session = null;
    lastFrame = undefined;
    recent = [];
    error = formatText(reason, 240) || undefined;
    publish();
    return snapshot();
  }

  async function start(input) {
    const request = preferences(input);
    stop();
    const controller = new AbortController();
    preparing = controller;
    publish();
    try {
      const details = await abortable(controller.signal, async () => {
        await assertActive();
        controller.signal.throwIfAborted();
        return prepare(request, { signal: controller.signal });
      });
      controller.signal.throwIfAborted();
      await assertActive();
      controller.signal.throwIfAborted();
      if (preparing !== controller || disposed) throw abortError('A configuração do Coach foi interrompida.');
      if (details?.sourceId !== request.sourceId || !formatText(details.sourceName, 180) || !formatText(details.provider, 100)) {
        throw new Error('A janela ou o provedor deixou de estar disponível.');
      }
      session = Object.freeze({ ...details, ...request, sourceName: formatText(details.sourceName, 180),
        provider: formatText(details.provider, 100), remote: details.remote === true });
      phase = 'watching';
    } catch (cause) {
      if (preparing === controller && cause?.code !== 'COACH_ABORTED') {
        error = formatText(cause?.message, 240) || 'Não foi possível iniciar o Coach.';
      }
      throw cause;
    } finally {
      if (preparing === controller) {
        preparing = undefined;
        schedule();
        publish();
      }
    }
    return snapshot();
  }

  function deliver(text, selected) {
    if (!text || repeatedAdvice(text, recent)) return;
    const tip = { id: randomUUID(), text, at: new Date(clock.now()).toISOString() };
    history = [tip, ...history].slice(0, HISTORY_LIMIT);
    recent = [normalizedAdvice(text), ...recent].slice(0, 12);
    if (selected.notifications && notify) {
      void Promise.resolve().then(() => {
        if (session === selected && phase === 'watching') return notify({ ...tip }, selected);
        return undefined;
      }).catch(() => {});
    }
  }

  function sample(manual) {
    if (disposed || phase !== 'watching' || !session) return Promise.resolve(snapshot());
    if (active) return active.promise;
    clearSchedule();
    const selected = session;
    const controller = new AbortController();
    const operation = { controller, promise: undefined };
    active = operation;
    const { signal } = controller;
    const deadline = clock.setTimeout(() => controller.abort(new Error('O Coach atingiu o tempo limite de análise.')), SAMPLE_LIMIT_MS);
    deadline?.unref?.();
    operation.promise = abortable(signal, async () => {
      await assertActive();
      signal.throwIfAborted();
      const frame = await capture(selected, { signal });
      signal.throwIfAborted();
      const dataUrl = frame?.dataUrl;
      if (typeof dataUrl !== 'string' || dataUrl.length > MAX_FRAME_LENGTH || !/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/]/i.test(dataUrl)) {
        throw new Error('A janela selecionada não retornou uma imagem válida.');
      }
      const fingerprint = createHash('sha256').update(dataUrl).digest('hex');
      if (!manual && fingerprint === lastFrame) return;
      await assertActive();
      signal.throwIfAborted();
      const response = await analyze(selected, { dataUrl, signal });
      signal.throwIfAborted();
      await assertActive();
      signal.throwIfAborted();
      if (active !== operation || session !== selected || phase !== 'watching') return;
      if (typeof response?.message !== 'string') throw new Error('O provedor não retornou um parecer válido.');
      lastFrame = fingerprint;
      deliver(formatText(response.message, 1800), selected);
    }).catch((cause) => {
      if (active !== operation || session !== selected || cause?.code === 'COACH_ABORTED') return;
      phase = 'paused';
      error = formatText(cause?.message, 240) || 'O Coach pausou após uma falha na análise.';
    }).finally(() => {
      clock.clearTimeout(deadline);
      if (active !== operation) return;
      active = undefined;
      schedule();
      publish();
    }).then(snapshot);
    publish();
    return operation.promise;
  }

  function pause() {
    if (phase === 'watching') {
      clearSchedule();
      cancelSample('A análise foi pausada.');
      phase = 'paused';
      publish();
    }
    return snapshot();
  }

  async function resume() {
    if (phase === 'paused') {
      const selected = session;
      await assertActive();
      if (session !== selected || phase !== 'paused') return snapshot();
      error = undefined;
      phase = 'watching';
      schedule();
      publish();
    }
    return snapshot();
  }

  function invoke(action, payload = {}) {
    if (disposed) throw new Error('O Coach foi encerrado.');
    switch (action) {
      case 'coach:status': return snapshot();
      case 'coach:start': return start(payload);
      case 'coach:analyze': return sample(true);
      case 'coach:pause': return pause();
      case 'coach:resume': return resume();
      case 'coach:stop': return stop();
      case 'coach:clear':
        history = [];
        recent = [];
        lastFrame = undefined;
        publish();
        return snapshot();
      default: throw new Error('Ação do Coach indisponível.');
    }
  }

  return {
    invoke,
    stop,
    dispose() {
      if (disposed) return;
      disposed = true;
      history = [];
      stop();
    },
  };
}

module.exports = { createCoach };
