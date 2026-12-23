const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { isWithin, validName } = require('./files.cjs');

const MINIMUM_DAYS = 7;
const MINIMUM_AGE = MINIMUM_DAYS * 86400 * 1000;
const BATCH_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const MAX_BATCH = 120;

function existingRegularFile(filename) {
  return fs.lstat(filename).then(stat => stat.isFile() ? stat : null, (error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
}

function safeOriginalName(name) {
  try {
    return validName(name) === name;
  } catch {
    return false;
  }
}

function oldEnough(stat, cutoff) {
  return stat.mtimeMs <= cutoff && stat.ctimeMs <= cutoff;
}

function publicFile(entry) {
  return { name: entry.name, size: entry.stat.size, modified: entry.stat.mtime.toISOString() };
}

function createTemporaryFiles({ tempDirectory, dataDir, now = Date.now }) {
  const quarantine = path.join(dataDir, 'temporary-quarantine');
  let pending = Promise.resolve();

  function serialized(fn) {
    const work = pending.then(fn);
    pending = work.catch(() => {});
    return work;
  }

  async function readTemp() {
    if (!tempDirectory) throw new Error('A limpeza de temporários usa a pasta local do usuário no Windows.');
    const parent = await fs.realpath(path.dirname(tempDirectory));
    const temp = await fs.realpath(tempDirectory);
    if (!isWithin(parent, temp) || !(await fs.lstat(tempDirectory)).isDirectory()) {
      throw new Error('A pasta de temporários do usuário foi redirecionada.');
    }
    return temp;
  }

  async function candidates(temp) {
    const directory = await fs.opendir(temp);
    const cutoff = now() - MINIMUM_AGE;
    const result = [];
    let scanned = 0;
    for await (const item of directory) {
      if (++scanned > 5000) break;
      if (!item.isFile() || !safeOriginalName(item.name)) continue;
      const stat = await existingRegularFile(path.join(temp, item.name)).catch(() => null);
      if (stat && oldEnough(stat, cutoff)) result.push({ name: item.name, stat });
    }
    return result.sort((a, b) => b.stat.size - a.stat.size).slice(0, MAX_BATCH);
  }

  async function batchDirectory(id) {
    if (typeof id !== 'string' || !BATCH_ID.test(id)) throw new Error('Selecione um lote de quarentena.');
    const folder = path.join(quarantine, id);
    const parent = await fs.realpath(quarantine);
    if (!(await fs.lstat(quarantine)).isDirectory() || !(await fs.lstat(folder)).isDirectory() ||
        !isWithin(parent, await fs.realpath(folder))) throw new Error('A pasta de quarentena foi redirecionada.');
    return folder;
  }

  async function readBatch(id) {
    const folder = await batchDirectory(id);
    const manifestPath = path.join(folder, 'manifest.json');
    const stat = await existingRegularFile(manifestPath);
    if (!stat || stat.size > 128 * 1024) throw new Error('O catálogo do lote não está disponível.');
    const record = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    if (!Array.isArray(record.files) || record.files.length > MAX_BATCH || typeof record.created !== 'string') {
      throw new Error('O catálogo do lote é inválido.');
    }
    const entries = [];
    for (const file of record.files) {
      if (!safeOriginalName(file.name) || typeof file.key !== 'string' || !BATCH_ID.test(file.key)) continue;
      const filename = path.join(folder, file.key);
      const item = await existingRegularFile(filename);
      if (item) entries.push({ name: file.name, filename, size: item.size });
    }
    return { id, folder, manifestPath, created: record.created, entries };
  }

  async function batches() {
    const children = await fs.readdir(quarantine, { withFileTypes: true }).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const valid = [];
    for (const child of children.filter(entry => entry.isDirectory() && BATCH_ID.test(entry.name)).slice(0, 200)) {
      const batch = await readBatch(child.name).catch(() => null);
      if (batch?.entries.length) valid.push({
        id: batch.id, created: batch.created, files: batch.entries.length,
        totalBytes: batch.entries.reduce((sum, item) => sum + item.size, 0),
      });
    }
    return valid.sort((a, b) => b.created.localeCompare(a.created));
  }

  async function clearEmptyBatch(batch) {
    const entries = await fs.readdir(batch.folder);
    if (entries.length === 1 && entries[0] === 'manifest.json') {
      await fs.unlink(batch.manifestPath);
      await fs.rmdir(batch.folder).catch(() => {});
    }
  }

  async function quarantineSelected(names) {
    if (!Array.isArray(names) || !names.length || names.length > MAX_BATCH || names.some(name => !safeOriginalName(name))) {
      throw new Error('Selecione os arquivos temporários que deseja mover para quarentena.');
    }
    const temp = await readTemp();
    const selected = new Set(names);
    const eligible = (await candidates(temp)).filter(item => selected.has(item.name));
    if (!eligible.length) throw new Error('Os itens selecionados já não estão disponíveis para limpeza.');
    await fs.mkdir(quarantine, { recursive: true });
    if (!(await fs.lstat(quarantine)).isDirectory() ||
        (await fs.stat(temp)).dev !== (await fs.stat(quarantine)).dev) {
      throw new Error('A quarentena precisa ficar na mesma unidade dos arquivos temporários.');
    }
    const id = randomUUID();
    const folder = path.join(quarantine, id);
    await fs.mkdir(folder);
    const files = eligible.map(entry => ({ name: entry.name, key: randomUUID() }));
    const manifestPath = path.join(folder, 'manifest.json');
    await fs.writeFile(manifestPath, JSON.stringify({ created: new Date(now()).toISOString(), files }),
      { encoding: 'utf8', flag: 'wx', flush: true });
    const moved = [];
    let totalBytes = 0;
    for (const [index, file] of files.entries()) {
      const original = path.join(temp, file.name);
      try {
        const stat = await existingRegularFile(original);
        const snapshot = eligible[index].stat;
        if (!stat || stat.ino !== snapshot.ino || stat.ctimeMs !== snapshot.ctimeMs || stat.mtimeMs !== snapshot.mtimeMs) continue;
        await fs.rename(original, path.join(folder, file.key));
        moved.push(file.name);
        totalBytes += stat.size;
      } catch {
        // File can be locked or replaced by another process while the list is visible.
      }
    }
    if (!moved.length) await clearEmptyBatch({ folder, manifestPath });
    return { id: moved.length ? id : null, moved, skipped: [...selected].filter(name => !moved.includes(name)), totalBytes };
  }

  async function restoreBatch(id) {
    const [temp, batch] = await Promise.all([readTemp(), readBatch(id)]);
    const restored = [];
    const skipped = [];
    for (const file of batch.entries) {
      const target = path.join(temp, file.name);
      try {
        await fs.link(file.filename, target);
        try {
          await fs.unlink(file.filename);
        } catch (error) {
          await fs.unlink(target).catch(() => {});
          throw error;
        }
        restored.push(file.name);
      } catch {
        skipped.push(file.name);
      }
    }
    if (!skipped.length) await clearEmptyBatch(batch);
    return { restored, skipped };
  }

  async function purgeBatch(id) {
    const batch = await readBatch(id);
    let purged = 0;
    let totalBytes = 0;
    const skipped = [];
    for (const file of batch.entries) {
      try {
        await fs.unlink(file.filename);
        purged++;
        totalBytes += file.size;
      } catch {
        skipped.push(file.name);
      }
    }
    if (!skipped.length) await clearEmptyBatch(batch);
    return { purged, skipped, totalBytes };
  }

  async function invoke(action, payload = {}) {
    if (action !== 'temp:list' && !tempDirectory) await readTemp();
    switch (action) {
      case 'temp:list': {
        if (!tempDirectory) return { supported: false, minimumDays: MINIMUM_DAYS, files: [], batches: [] };
        const [files, stored] = await Promise.all([readTemp().then(candidates), batches()]);
        return { supported: true, minimumDays: MINIMUM_DAYS, files: files.map(publicFile), batches: stored };
      }
      case 'temp:quarantine':
        return serialized(() => quarantineSelected(payload.names));
      case 'temp:restore':
        return serialized(() => restoreBatch(payload.id));
      case 'temp:purge':
        return serialized(() => purgeBatch(payload.id));
      default:
        throw new Error('Ação de temporários desconhecida.');
    }
  }

  return { invoke };
}

module.exports = { createTemporaryFiles };
