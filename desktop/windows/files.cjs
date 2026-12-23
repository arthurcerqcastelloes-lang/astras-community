const fs = require('node:fs/promises');
const path = require('node:path');

const NAME = /^[^<>:"/\\|?*\x00-\x1f]{1,180}$/u;
const RESERVED = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:[ .]|$)/iu;
const MAX_CONTENT_BYTES = 2 * 1024 * 1024;

function validName(name) {
  if (typeof name !== 'string' || !NAME.test(name) || name.trim() !== name ||
      name.endsWith('.') || RESERVED.test(name)) {
    throw new Error('Use um nome de arquivo ou pasta válido.');
  }
  return name;
}

function isWithin(directory, target) {
  const relative = path.relative(directory, target);
  return relative !== '' && relative !== '..' &&
    !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

async function rootDirectory(input) {
  if (typeof input !== 'string' || !path.isAbsolute(input)) {
    throw new Error('Escolha uma pasta pelo seletor de arquivos.');
  }
  const directory = await fs.realpath(input);
  if (!(await fs.stat(directory)).isDirectory()) {
    throw new Error('Selecione uma pasta válida.');
  }
  return directory;
}

async function searchFiles(directory, query) {
  if (typeof query !== 'string' || !query.trim() || query.length > 128) {
    throw new Error('Digite um termo de busca de até 128 caracteres.');
  }
  const needle = query.trim().toLocaleLowerCase('pt-BR');
  const results = [];
  const pending = [directory];
  let scanned = 0;
  let skipped = 0;
  while (pending.length && scanned < 10_000 && results.length < 100) {
    const folder = pending.pop();
    let entries;
    try {
      if (folder !== directory && !isWithin(directory, await fs.realpath(folder))) {
        skipped++;
        continue;
      }
      entries = await fs.opendir(folder);
    } catch {
      skipped++;
      continue;
    }
    for await (const entry of entries) {
      scanned++;
      if (entry.isSymbolicLink()) continue;
      if (!entry.isFile() && !entry.isDirectory()) continue;
      const target = path.join(folder, entry.name);
      if (entry.isDirectory()) pending.push(target);
      if (entry.name.toLocaleLowerCase('pt-BR').includes(needle)) {
        results.push({ name: entry.name, path: target, relativePath: path.relative(directory, target), type: entry.isDirectory() ? 'directory' : 'file' });
      }
      if (scanned >= 10_000 || results.length >= 100) break;
    }
  }
  return { results, scanned, skipped, truncated: scanned >= 10_000 || results.length >= 100 };
}

async function renameFile(directory, oldName, newName) {
  const source = path.join(directory, validName(oldName));
  const target = path.join(directory, validName(newName));
  if (!(await fs.lstat(source)).isFile()) {
    throw new Error('Escolha um arquivo comum da pasta autorizada.');
  }
  await fs.link(source, target);
  try {
    await fs.unlink(source);
  } catch (error) {
    await fs.unlink(target).catch(() => {});
    throw error;
  }
  return { path: target };
}

async function useFiles(action, payload) {
  const directory = await rootDirectory(payload.directory);
  switch (action) {
    case 'files:search':
      return searchFiles(directory, payload.query);
    case 'files:mkdir': {
      const target = path.join(directory, validName(payload.name));
      await fs.mkdir(target);
      return { path: target };
    }
    case 'files:write': {
      const target = path.join(directory, validName(payload.name));
      if (typeof payload.content !== 'string' || Buffer.byteLength(payload.content) > MAX_CONTENT_BYTES) {
        throw new Error('O conteúdo deve ser texto de até 2 MB.');
      }
      await fs.writeFile(target, payload.content, { encoding: 'utf8', flag: 'wx' });
      return { path: target };
    }
    case 'files:rename':
      return renameFile(directory, payload.oldName, payload.newName);
    default:
      throw new Error('Ação de arquivos desconhecida.');
  }
}

module.exports = { useFiles, isWithin, validName };
