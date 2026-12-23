const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCoachReminders, localCoachIntent } = require('../desktop/coach-reminders.cjs');

test('lembretes persistem, respeitam a parada e são entregues apenas uma vez', t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'astras-reminders-'));
  const messages = [];
  let now = 1000;
  let active = false;
  const options = { dataDir, deliver: text => messages.push(text), onUpdate() {}, canDeliver: () => active, now: () => now };
  const first = createCoachReminders(options);
  first.add({ text: 'Fazer uma pausa', minutes: 1 });
  assert.throws(() => first.add({ text: 'Inválido', minutes: 0 }), /prazo/);
  first.dispose();
  const second = createCoachReminders(options);
  t.after(() => { second.dispose(); fs.rmSync(dataDir, { force: true, recursive: true }); });
  const canceled = second.add({ text: 'Cancelar', minutes: 2 });
  second.cancel(canceled.id);
  assert.equal(second.snapshot().length, 1);
  now = 190000;
  second.checkDue();
  assert.deepEqual(messages, []);
  active = true;
  second.checkDue();
  second.checkDue();
  assert.deepEqual(messages, ['Fazer uma pausa']);
  assert.deepEqual(second.snapshot(), []);
});

test('comandos são explícitos e destinam mensagens ao próprio app', () => {
  assert.deepEqual(localCoachIntent('Astras, me lembre em 10 minutos: fazer uma pausa'),
    { action: 'reminder', minutes: 10, text: 'fazer uma pausa' });
  assert.deepEqual(localCoachIntent('Manda uma mensagem pra mim: já pode continuar'),
    { action: 'message', text: 'já pode continuar' });
  assert.deepEqual(localCoachIntent('Me lembre em cinco minutos de fazer uma pausa'),
    { action: 'reminder', minutes: 5, text: 'fazer uma pausa' });
  assert.deepEqual(localCoachIntent('Pare o coach'), { action: 'stop' });
  assert.equal(localCoachIntent('Como se manda uma mensagem no WhatsApp?'), null);
});
