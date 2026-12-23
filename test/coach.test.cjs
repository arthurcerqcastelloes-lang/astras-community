const assert = require('node:assert/strict');
const { test } = require('node:test');
const { setImmediate: flush } = require('node:timers/promises');
const { createCoach } = require('../desktop/coach.cjs');

const windowId = 'window:42:0';
const frame = 'data:image/png;base64,Y29hY2g=';
const otherFrame = 'data:image/png;base64,Y29hY2gy';
const request = { sourceId: windowId, goal: 'Revisar o trabalho', interval: 20, notifications: true };

function fakeClock() {
  let time = 1000;
  let nextId = 0;
  const timers = new Map();
  const clock = {
    now: () => time,
    setTimeout(callback, delay) {
      const id = ++nextId;
      timers.set(id, { callback, when: time + delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    async advance(delay) {
      const end = time + delay;
      for (;;) {
        const due = [...timers.entries()].filter(([, entry]) => entry.when <= end).sort((a, b) => a[1].when - b[1].when)[0];
        if (!due) break;
        const [id, { when, callback }] = due;
        time = when;
        timers.delete(id);
        callback();
        await flush();
      }
      time = end;
      await flush();
    },
  };
  return clock;
}

function deferred() {
  let resolve;
  const promise = new Promise((accept) => { resolve = accept; });
  return { promise, resolve };
}

function fixture(t, hooks = {}) {
  const clock = fakeClock();
  const updates = [];
  const service = createCoach({
    prepare: async ({ sourceId }) => ({ sourceId, sourceName: 'Editor', provider: 'Ollama', remote: false }),
    capture: async () => ({ dataUrl: frame, name: 'Editor' }),
    analyze: async () => ({ message: 'Salve suas alterações antes de continuar.' }),
    onUpdate: (state) => updates.push(state),
    clock, ...hooks,
  });
  t.after(() => service.dispose());
  return { clock, updates, service };
}

test('schedules one selected window and skips identical automatic frames', async (t) => {
  const captured = [];
  const analyzed = [];
  const notified = [];
  const { service, clock, updates } = fixture(t, {
    capture: async (selected) => { captured.push(selected.sourceId); return { dataUrl: frame, name: selected.sourceName }; },
    analyze: async (selected, { dataUrl }) => {
      assert.equal(selected.goal, request.goal);
      assert.equal(Object.isFrozen(selected), true);
      analyzed.push(dataUrl);
      return { message: 'Salve suas alterações antes de continuar.' };
    },
    notify: (tip) => notified.push(tip.text),
  });
  const started = await service.invoke('coach:start', request);
  assert.equal(started.status, 'watching');
  assert.equal(started.sourceName, 'Editor');
  assert.equal(started.provider, 'Ollama');
  assert.equal(started.nextAt, new Date(21000).toISOString());
  assert.deepEqual(captured, []);
  await clock.advance(20000);
  await clock.advance(20000);
  assert.deepEqual(captured, [windowId, windowId]);
  assert.deepEqual(analyzed, [frame]);
  const manual = await service.invoke('coach:analyze');
  assert.deepEqual(analyzed, [frame, frame]);
  assert.equal(manual.history.length, 1);
  assert.deepEqual(notified, [manual.history[0].text]);
  assert.equal(JSON.stringify(updates).includes('data:image/'), false);
  assert.equal(JSON.stringify(updates).includes(windowId), false);
  assert.deepEqual(service.invoke('coach:clear').history, []);
});

test('keeps one sample in flight and ignores late results from a paused sample', async (t) => {
  const wait = deferred();
  let calls = 0;
  let firstSignal;
  const { service, clock } = fixture(t, {
    analyze: async (_session, { signal }) => {
      calls += 1;
      if (calls === 1) { firstSignal = signal; return wait.promise; }
      return { message: 'Análise após retomar.' };
    },
  });
  await service.invoke('coach:start', request);
  const first = service.invoke('coach:analyze');
  const second = service.invoke('coach:analyze');
  assert.strictEqual(first, second);
  await flush();
  const paused = service.invoke('coach:pause');
  assert.equal(paused.status, 'paused');
  assert.equal(paused.busy, false);
  assert.equal(firstSignal.aborted, true);
  await first;
  wait.resolve({ message: 'Resposta atrasada.' });
  await flush();
  assert.deepEqual(service.invoke('coach:status').history, []);
  assert.equal((await service.invoke('coach:resume')).status, 'watching');
  await clock.advance(20000);
  assert.equal(calls, 2);
  assert.equal(service.invoke('coach:status').history[0].text, 'Análise após retomar.');
});

test('does not start after setup consent arrives late following an emergency stop', async (t) => {
  const wait = deferred();
  let setupSignal;
  const { service, clock } = fixture(t, {
    prepare: async (_input, { signal }) => { setupSignal = signal; return wait.promise; },
    capture: async () => { throw new Error('Uma sessão parada não deve capturar.'); },
  });
  const promise = service.invoke('coach:start', request);
  const rejected = assert.rejects(promise, /configuração do Coach foi interrompida/);
  await flush();
  assert.equal(service.invoke('coach:status').busy, true);
  assert.equal(service.stop('Botão de emergência.').status, 'idle');
  assert.equal(setupSignal.aborted, true);
  wait.resolve({ sourceId: windowId, sourceName: 'Editor', provider: 'Ollama' });
  await rejected;
  await clock.advance(200000);
  assert.equal(service.invoke('coach:status').error, 'Botão de emergência.');
  assert.equal(service.invoke('coach:status').busy, false);
});

test('rechecks active permission before inference and pauses without background retries', async (t) => {
  let revoked = false;
  let analyzed = 0;
  let captured = 0;
  const { service, clock } = fixture(t, {
    assertActive() { if (revoked) throw new Error('Permissão revogada.'); },
    capture: async () => { captured += 1; revoked = true; return { dataUrl: frame }; },
    analyze: async () => { analyzed += 1; return { message: 'Inesperado' }; },
  });
  await service.invoke('coach:start', request);
  await clock.advance(20000);
  assert.equal(service.invoke('coach:status').status, 'paused');
  assert.equal(service.invoke('coach:status').nextAt, undefined);
  assert.match(service.invoke('coach:status').error, /Permissão revogada/);
  await clock.advance(200000);
  assert.equal(captured, 1);
  assert.equal(analyzed, 0);
});

test('validates source and intervals and pauses when a frame is unusable', async (t) => {
  let chosen = 'window:77:0';
  let analyzed = 0;
  const { service } = fixture(t, {
    prepare: async () => ({ sourceId: chosen, sourceName: 'Editor', provider: 'Ollama' }),
    capture: async () => ({ dataUrl: 'https://example.invalid/frame' }),
    analyze: async () => { analyzed += 1; return { message: 'Inesperado' }; },
  });
  await assert.rejects(service.invoke('coach:start', { ...request, interval: 19 }), /20 e 180/);
  await assert.rejects(service.invoke('coach:start', request), /janela ou o provedor/);
  chosen = windowId;
  await service.invoke('coach:start', request);
  const sampled = await service.invoke('coach:analyze');
  assert.equal(sampled.status, 'paused');
  assert.match(sampled.error, /imagem válida/);
  assert.equal(analyzed, 0);
});

test('times out stalled inference, releases the busy state and suppresses late tips', async (t) => {
  const wait = deferred();
  let remoteSignal;
  const { service, clock } = fixture(t, {
    analyze: async (_session, { signal }) => { remoteSignal = signal; return wait.promise; },
  });
  await service.invoke('coach:start', request);
  const pending = service.invoke('coach:analyze');
  await flush();
  await clock.advance(90000);
  const expired = await pending;
  assert.equal(expired.busy, false);
  assert.equal(expired.status, 'paused');
  assert.match(expired.error, /tempo limite/);
  assert.equal(remoteSignal.aborted, true);
  wait.resolve({ message: 'Atrasada' });
  await flush();
  assert.deepEqual(service.invoke('coach:status').history, []);
});

test('accepts new figures while avoiding repeated advice with identical figures', async (t) => {
  let selectedFrame = frame;
  let volume = 50;
  const { service } = fixture(t, {
    capture: async () => ({ dataUrl: selectedFrame }),
    analyze: async () => ({ message: `O volume ficou em ${volume} por cento neste momento durante a medição.` }),
  });
  await service.invoke('coach:start', request);
  assert.equal((await service.invoke('coach:analyze')).history.length, 1);
  selectedFrame = otherFrame;
  assert.equal((await service.invoke('coach:analyze')).history.length, 1);
  volume = 60;
  const updated = await service.invoke('coach:analyze');
  assert.equal(updated.history.length, 2);
  assert.match(updated.history[0].text, /60/);
});

test('remote consent is specific to a start request and does not carry to a later session', async (t) => {
  const { service } = fixture(t, {
    async prepare(input) {
      if (!input.allowRemote) throw new Error('Envio remoto não autorizado.');
      return { sourceId: input.sourceId, sourceName: 'Editor', provider: 'Provedor visual', remote: true };
    },
  });
  await assert.rejects(service.invoke('coach:start', request), /não autorizado/);
  const approved = await service.invoke('coach:start', { ...request, allowRemote: true });
  assert.equal(approved.remote, true);
  assert.equal(approved.status, 'watching');
  assert.equal(Object.hasOwn(approved, 'allowRemote'), false);
  service.stop();
  await assert.rejects(service.invoke('coach:start', request), /não autorizado/);
  assert.equal(service.invoke('coach:status').status, 'idle');
});
