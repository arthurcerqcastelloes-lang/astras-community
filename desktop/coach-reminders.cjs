const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const maxReminders = 32;
function reminderText(value) {
  if (typeof value !== 'string') throw new Error('Escreva a mensagem do lembrete.');
  const text = value.trim();
  if (!text || text.length > 360 || /[\x00-\x1f\x7f]/u.test(text)) {
    throw new Error('Escreva uma mensagem em uma linha de até 360 caracteres.');
  }
  return text;
}

function createCoachReminders({ dataDir, deliver, onUpdate, canDeliver, now = Date.now }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const filename = path.join(dataDir, 'coach-reminders.json');
  let reminders = [];
  try {
    const saved = JSON.parse(fs.readFileSync(filename, 'utf8'));
    if (!Array.isArray(saved) || saved.length > maxReminders) throw new Error('Formato inválido.');
    reminders = saved.map(({ id, text, dueAt }) => {
      if (typeof id !== 'string' || !Number.isFinite(Date.parse(dueAt))) throw new Error('Formato inválido.');
      return { id, text: reminderText(text), dueAt };
    }).sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Os lembretes anteriores não puderam ser lidos.');
  }

  function commit(next) {
    const stage = filename + '.' + randomUUID() + '.tmp';
    try {
      fs.writeFileSync(stage, JSON.stringify(next, null, 2), { mode: 0o600, flag: 'wx' });
      fs.renameSync(stage, filename);
    } finally {
      fs.rmSync(stage, { force: true });
    }
    reminders = next;
    onUpdate();
  }

  function checkDue() {
    const first = reminders[0];
    if (!first || Date.parse(first.dueAt) > now() || !canDeliver()) return;
    // Persist before enqueueing the message so that a restart cannot deliver it twice.
    commit(reminders.slice(1));
    deliver(first.text);
  }

  const timer = setInterval(() => {
    try { checkDue(); } catch (error) { console.error('Falha ao processar lembrete:', error.code || error.name); }
  }, 1000);
  timer.unref();

  return {
    snapshot: () => structuredClone(reminders),
    add(payload) {
      if (reminders.length >= maxReminders) throw new Error('Você já tem 32 lembretes programados.');
      if (!Number.isSafeInteger(payload.minutes) || payload.minutes < 1 || payload.minutes > 1440) {
        throw new Error('Escolha um prazo entre 1 e 1.440 minutos.');
      }
      const item = { id: randomUUID(), text: reminderText(payload.text), dueAt: new Date(now() + payload.minutes * 60000).toISOString() };
      commit([...reminders, item].sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt)));
      return item;
    },
    cancel(id) {
      if (reminders.some(item => item.id === id)) commit(reminders.filter(item => item.id !== id));
    },
    checkDue,
    dispose() { clearInterval(timer); },
  };
}

function localCoachIntent(value) {
  if (typeof value !== 'string' || value.length > 420 || /[\r\n]/.test(value)) return null;
  const request = value.trim().replace(/^astr[aá]s[ ,:]+/iu, '');
  if (/^(?:pare|p[aá]use|encerre|interrompa) (?:o )?coach[.!]?$/iu.test(request)) return { action: 'stop' };
  const amounts = { um: 1, dois: 2, três: 3, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8,
    nove: 9, dez: 10, quinze: 15, vinte: 20, trinta: 30 };
  const reminder = /^me lembr[ea](?:r)? em\s+(\d{1,4}|[\p{L}]+)\s+minutos?(?:\s*[:,-]\s*|\s+(?:de|para)\s+)(.+)$/iu.exec(request);
  if (reminder) {
    const key = reminder[1].toLocaleLowerCase('pt-BR');
    const minutes = Object.hasOwn(amounts, key) ? amounts[key] : Number(key);
    return { action: 'reminder', minutes, text: reminder[2] };
  }
  const message = /^(?:mand[ae]|envi[ae]) (?:uma )?(?:msg|mensagem|notifica[cç][aã]o)(?: (?:para|pra) mim)?(?:\s*:\s*|\s+dizendo\s+)(.+)$/iu.exec(request);
  return message ? { action: 'message', text: message[1] } : null;
}

module.exports = { createCoachReminders, reminderText, localCoachIntent };
