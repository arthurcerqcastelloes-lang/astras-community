'use strict';

const fs = require('node:fs');
const files = fs.promises;
const path = require('node:path');
const { promisify } = require('node:util');
const { createHash } = require('node:crypto');
const { Transform, Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { crc32 } = require('node:zlib');
const yauzl = require('yauzl');
const yazl = require('yazl');

const MiB = 1024 * 1024;
const ARCHIVE_LIMIT = 1024 * MiB;
const ARCHIVE_ENTRIES = 10_000;
const SCAN_ENTRIES = 25_000;
const HASH_LIMIT = 512 * MiB;
const LIST_LIMIT = 50;
const OLD_ENOUGH = 180 * 86_400_000;
const STAGE_PREFIX = '.astras-stage-';
const ZONE_STREAM = ':Zone.Identifier';
const ZONE_READ_LIMIT = 4096;
const READ_FLAGS = fs.constants.O_RDONLY | (process.platform === 'win32' ? 0 : fs.constants.O_NOFOLLOW || 0);
const invalidName = /[<>:"|?*\u0000-\u001f\u007f]/u;
const deviceName = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/iu;
const canCopyExclusively = new Set(['EXDEV', 'EMLINK', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EPERM']);
const statOptions = { bigint: true };
const openFd = promisify(fs.open);
const closeFd = promisify(fs.close);
const statFd = promisify(fs.fstat);

function relativeName(value, allowRoot = false) {
  if (allowRoot && (value == null || value === '' || value === '.')) return '';
  if (typeof value !== 'string' || !value || value.length > 2048 || value.includes('\\')) {
    throw new Error('Use um caminho relativo à pasta autorizada.');
  }
  const names = value.split('/');
  if (names.length > 64 || names.some(name => !name || name.length > 240 || invalidName.test(name)
      || name === '.' || name === '..' || /[. ]$/u.test(name) || deviceName.test(name)
      || name.toLowerCase().startsWith(STAGE_PREFIX))) {
    throw new Error('O caminho contém um nome inválido ou reservado.');
  }
  return names.join('/');
}

function folded(value) {
  return value.normalize('NFC').toLocaleLowerCase('en-US');
}

function sameNode(a, b) {
  return a.dev === b.dev && a.ino === b.ino;
}

function sameFile(a, b) {
  return sameNode(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

function relativeParent(rel) {
  const parent = path.posix.dirname(rel);
  return parent === '.' ? '' : parent;
}

function relativeChild(parent, name) {
  return parent ? `${parent}/${name}` : name;
}

function addFile(directory, name) {
  return path.join(directory, ...name.split('/'));
}

async function inspect(root, rel) {
  let location = root;
  let stat = await files.lstat(location, statOptions);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('A pasta autorizada mudou.');
  const names = rel ? rel.split('/') : [];
  for (let index = 0; index < names.length; index += 1) {
    location = path.join(location, names[index]);
    stat = await files.lstat(location, statOptions);
    if (stat.isSymbolicLink() || (index < names.length - 1 && !stat.isDirectory())) {
      throw new Error('O caminho contém um link ou uma pasta indisponível.');
    }
  }
  const canonical = await files.realpath(location);
  if (path.relative(location, canonical) !== '') throw new Error('O caminho contém um redirecionamento.');
  return { location, stat };
}

async function assertAbsent(parent, basename) {
  // lstat detects existing links even when they point to missing targets.
  try {
    await files.lstat(path.join(parent, basename));
    throw new Error('O destino já existe. Escolha outro nome.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function forOutput(root, target) {
  const parentPath = relativeParent(target);
  const parent = await inspect(root, parentPath);
  if (!parent.stat.isDirectory()) throw new Error('A pasta de destino precisa existir.');
  const name = path.posix.basename(target);
  await assertAbsent(parent.location, name);
  return { ...parent, parentPath, name, target: path.join(parent.location, name) };
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < MiB) return `${Math.ceil(bytes / 1024)} KB`;
  return `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(bytes / MiB)} MB`;
}

function previewNames(rows) {
  const visible = rows.slice(0, 8).map(({ path: name }) =>
    name.length > 160 ? `${name.slice(0, 77)}…${name.slice(-82)}` : name);
  if (rows.length > visible.length) visible.push(`Mais ${rows.length - visible.length} itens`);
  return visible.length ? `\n\n${visible.join('\n')}` : '';
}

function nameError(error) {
  if (error.code === 'EEXIST') return new Error('O destino já existe. Escolha outro nome.');
  if (error.code === 'ENOENT') return new Error('Um arquivo ou uma pasta já não está disponível.');
  if (error.code === 'EACCES' || error.code === 'EPERM') return new Error('O sistema bloqueou o acesso ao arquivo ou à pasta.');
  if (error.code === 'ENOSPC') return new Error('O armazenamento não tem espaço suficiente.');
  return error;
}

async function openChecked(root, rel, expected) {
  const source = await inspect(root, rel);
  if (!source.stat.isFile() || !sameFile(expected, source.stat)) {
    throw new Error('Um arquivo selecionado mudou. Atualize a seleção e tente novamente.');
  }
  const handle = await files.open(source.location, READ_FLAGS);
  try {
    if (!sameFile(expected, await handle.stat(statOptions))) throw new Error('Um arquivo selecionado mudou durante a leitura.');
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function* readChecked(root, row, guard) {
  const handle = await openChecked(root, row.path, row.stat);
  try {
    let size = 0;
    for await (const chunk of handle.createReadStream({ autoClose: false, highWaterMark: MiB })) {
      guard.check();
      size += chunk.length;
      if (size > row.bytes) throw new Error('Um arquivo selecionado cresceu durante a leitura.');
      yield chunk;
    }
    if (size !== row.bytes || !sameFile(row.stat, await handle.stat(statOptions))) {
      throw new Error('Um arquivo selecionado mudou durante a leitura.');
    }
  } finally {
    await handle.close();
  }
}

async function publishFile(source, destination) {
  try {
    await files.link(source, destination);
  } catch (error) {
    if (!canCopyExclusively.has(error.code)) throw error;
    await files.copyFile(source, destination, fs.constants.COPYFILE_EXCL);
  }
}

async function removeStage(location, identity) {
  try {
    const current = await files.lstat(location, statOptions);
    if (current.isDirectory() && sameNode(current, identity)) await files.rm(location, { recursive: true, force: true });
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Limpeza da pasta temporária de ZIP:', error.code || error.message);
  }
}

async function withStage(parent, operation) {
  const stage = await files.mkdtemp(path.join(parent.location, `${STAGE_PREFIX}zip-`));
  const identity = await files.lstat(stage, statOptions);
  try {
    return await operation(stage);
  } finally {
    await removeStage(stage, identity);
  }
}

function makeReportRow(rel, stat) {
  return { path: rel, bytes: Number(stat.size), modifiedAt: new Date(Number(stat.mtimeMs)).toISOString() };
}

function isCache(rel) {
  const items = rel.toLowerCase().split('/');
  return items.slice(0, -1).some(name => /^(?:cache|caches|\.cache|temp|tmp|__pycache__|shadercache|gpucache|code cache|dawncache)$/u.test(name))
    || /\.(tmp|temp|dmp|cache|crdownload)$/u.test(items.at(-1));
}

async function scan(root, folder, withDuplicates, guard) {
  const start = await inspect(root, folder);
  if (!start.stat.isDirectory()) throw new Error('Escolha uma pasta para analisar.');
  const summary = { files: 0, folders: 0, bytes: 0, skipped: 0, truncated: false };
  const all = [];
  const empty = [];
  const bySize = new Map();
  const todo = [folder];
  let visited = 0;
  while (todo.length && !summary.truncated) {
    guard.check();
    const current = todo.pop();
    let directory;
    try {
      const inspected = await inspect(root, current);
      directory = await files.opendir(inspected.location);
    } catch (error) {
      if (current === folder) throw error;
      summary.skipped += 1;
      continue;
    }
    let entries = 0;
    for await (const entry of directory) {
      entries += 1;
      if (++visited > SCAN_ENTRIES) {
        summary.truncated = true;
        break;
      }
      guard.check();
      const rel = relativeChild(current, entry.name);
      if (entry.name.toLowerCase().startsWith(STAGE_PREFIX)) {
        summary.skipped += 1;
        continue;
      }
      let stat;
      try {
        relativeName(rel);
        stat = await files.lstat(addFile(root, rel), statOptions);
      } catch {
        summary.skipped += 1;
        continue;
      }
      if (stat.isDirectory() && !stat.isSymbolicLink()) {
        summary.folders += 1;
        todo.push(rel);
      } else if (stat.isFile() && !stat.isSymbolicLink()) {
        const row = makeReportRow(rel, stat);
        summary.files += 1;
        summary.bytes += row.bytes;
        all.push(row);
        if (withDuplicates && row.bytes) {
          if (!bySize.has(row.bytes)) bySize.set(row.bytes, []);
          bySize.get(row.bytes).push({ ...row, stat });
        }
      } else {
        summary.skipped += 1;
      }
    }
    if (entries === 0 && current) empty.push({ path: current });
  }
  const duplicates = [];
  let consumed = 0;
  let hashTruncated = false;
  for (const [size, rows] of bySize) {
    if (rows.length < 2) continue;
    const digests = new Map();
    const identities = new Set();
    for (const row of rows) {
      guard.check();
      const identity = `${row.stat.dev}:${row.stat.ino}`;
      if (identities.has(identity)) continue;
      identities.add(identity);
      if (size > 128 * MiB || consumed + size > HASH_LIMIT) {
        hashTruncated = true;
        continue;
      }
      consumed += size;
      let digest;
      try {
        const hash = createHash('sha256');
        for await (const chunk of readChecked(root, row, guard)) hash.update(chunk);
        digest = hash.digest('hex');
      } catch {
        guard.check(true);
        summary.skipped += 1;
        continue;
      }
      if (!digests.has(digest)) digests.set(digest, []);
      digests.get(digest).push(row.path);
    }
    for (const paths of digests.values()) {
      if (paths.length > 1) duplicates.push({ bytes: size, paths, savings: size * (paths.length - 1) });
    }
  }
  guard.check(true);
  const largest = all.sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));
  const old = all.filter(row => Date.now() - Date.parse(row.modifiedAt) >= OLD_ENOUGH)
    .sort((a, b) => a.modifiedAt.localeCompare(b.modifiedAt));
  return {
    summary: { ...summary, truncated: summary.truncated || hashTruncated },
    largest: largest.slice(0, LIST_LIMIT),
    old: old.slice(0, LIST_LIMIT),
    empty: empty.slice(0, LIST_LIMIT),
    cache: all.filter(row => isCache(row.path)).slice(0, LIST_LIMIT),
    duplicates: duplicates.sort((a, b) => b.savings - a.savings).slice(0, LIST_LIMIT)
      .map(group => ({ ...group, paths: group.paths.slice(0, 35), count: group.paths.length })),
    scannedAt: new Date().toISOString()
  };
}

async function packPlan(root, selection, output, guard) {
  if (!Array.isArray(selection) || !selection.length || selection.length > 256) {
    throw new Error('Selecione de 1 a 256 caminhos para compactar.');
  }
  const todo = [...new Set(selection.map(item => relativeName(item)))].reverse();
  const used = new Map();
  const components = new Map();
  const rows = [];
  let bytes = 0;
  while (todo.length) {
    guard.check();
    const rel = todo.pop();
    const key = folded(rel);
    if (used.has(key)) {
      if (used.get(key) !== rel) throw new Error('Dois caminhos têm nomes equivalentes no Windows.');
      continue;
    }
    if (rows.length >= ARCHIVE_ENTRIES) throw new Error('O ZIP pode conter até 10 mil itens.');
    const segments = rel.split('/');
    for (let index = 1; index <= segments.length; index += 1) {
      const component = segments.slice(0, index).join('/');
      const foldedComponent = folded(component);
      if (components.has(foldedComponent) && components.get(foldedComponent) !== component) {
        throw new Error('Dois caminhos têm nomes equivalentes no Windows.');
      }
      components.set(foldedComponent, component);
    }
    const { location, stat } = await inspect(root, rel);
    if (!stat.isFile() && !stat.isDirectory()) throw new Error('Somente arquivos e pastas regulares podem ser compactados.');
    if (folded(output) === key) throw new Error('O destino não pode ser um arquivo selecionado.');
    const directory = stat.isDirectory();
    used.set(key, rel);
    if (directory) {
      if (folded(output).startsWith(`${key}/`)) throw new Error('Escolha um destino fora das pastas selecionadas.');
      const dir = await files.opendir(location);
      for await (const entry of dir) {
        guard.check();
        if (todo.length + rows.length >= ARCHIVE_ENTRIES) throw new Error('O ZIP pode conter até 10 mil itens.');
        todo.push(relativeName(relativeChild(rel, entry.name)));
      }
    }
    const row = makeReportRow(rel, stat);
    if (!directory) bytes += row.bytes;
    if (bytes > ARCHIVE_LIMIT) throw new Error('O ZIP pode conter até 1 GB de dados.');
    rows.push({ ...row, stat, directory });
  }
  return { rows, bytes, count: rows.filter(row => !row.directory).length };
}

async function verifySelectedDirectories(root, plan, guard) {
  for (const row of plan.rows) {
    if (!row.directory) continue;
    guard.check();
    const current = await inspect(root, row.path);
    if (!sameFile(row.stat, current.stat)) {
      throw new Error('Uma pasta selecionada mudou durante a operação.');
    }
  }
}

async function verifyParent(root, output, previous, guard) {
  guard.check(true);
  const current = await forOutput(root, output);
  if (!sameNode(previous.stat, current.stat)) throw new Error('A pasta de destino mudou durante a confirmação.');
  return current;
}

async function createZip(root, plan, output, guard) {
  const zip = new yazl.ZipFile();
  const active = new Set();
  zip.on('error', error => zip.outputStream.destroy(error));
  const writing = pipeline(zip.outputStream, fs.createWriteStream(output, { flags: 'wx', mode: 0o600 }));
  try {
    for (const row of plan.rows) {
      guard.check();
      const mtime = new Date(row.modifiedAt);
      if (row.directory) zip.addEmptyDirectory(`${row.path}/`, { mtime, mode: 0o40755 });
      else zip.addReadStreamLazy(row.path, { mtime, size: row.bytes, mode: 0o100644 }, callback => {
        const input = Readable.from(readChecked(root, row, guard), { objectMode: false });
        active.add(input);
        input.once('error', error => zip.outputStream.destroy(error));
        input.once('close', () => active.delete(input));
        callback(null, input);
      });
    }
    zip.end();
    await writing;
  } catch (error) {
    zip.outputStream.destroy();
    await writing.catch(() => {});
    throw error;
  } finally {
    for (const input of active) input.destroy();
  }
}

async function withZip(root, archive, fn) {
  const original = await inspect(root, archive);
  if (!original.stat.isFile() || original.stat.size > BigInt(ARCHIVE_LIMIT)) {
    throw new Error('Selecione um ZIP regular de até 1 GB.');
  }
  const fd = await openFd(original.location, READ_FLAGS);
  let zip;
  try {
    if (!sameFile(original.stat, await statFd(fd, statOptions))) throw new Error('O ZIP foi substituído antes da leitura.');
    try {
      zip = await yauzl.fromFdPromise(fd, { autoClose: false, strictFileNames: true, validateEntrySizes: true });
    } catch {
      throw new Error('O arquivo ZIP está inválido ou incompleto.');
    }
    const verify = async () => {
      const current = await inspect(root, archive);
      if (!sameFile(original.stat, current.stat) || !sameFile(original.stat, await statFd(fd, statOptions))) {
        throw new Error('O arquivo ZIP mudou durante a operação.');
      }
    };
    return await fn(zip, verify, original.location);
  } finally {
    if (zip) zip.close();
    else await closeFd(fd);
  }
}

function parseWindowsZone(buffer) {
  const utf16 = buffer[0] === 0xff && buffer[1] === 0xfe;
  const text = (utf16 ? buffer.subarray(2).toString('utf16le') : buffer.toString('utf8')).replace(/^\ufeff/u, '');
  let transfer = false;
  let zone = null;
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      transfer = /^\[ZoneTransfer\]$/iu.test(line);
      continue;
    }
    const match = transfer && /^ZoneId[ \t]*=[ \t]*([0-4])$/iu.exec(line);
    if (match) zone = Math.max(zone ?? 0, Number(match[1]));
  }
  return zone;
}

async function incomingWindowsZone(archivePath) {
  if (process.platform !== 'win32') return null;
  let handle;
  try {
    handle = await files.open(archivePath + ZONE_STREAM, 'r');
    const buffer = Buffer.alloc(ZONE_READ_LIMIT);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return parseWindowsZone(buffer.subarray(0, bytesRead));
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ENOTSUP', 'EOPNOTSUPP', 'EINVAL'].includes(error.code)) return null;
    throw new Error('Não foi possível verificar a marca de segurança do ZIP.');
  } finally {
    if (handle) await handle.close();
  }
}

async function preserveWindowsZone(destination, zone) {
  if (zone === null) return;
  try {
    await files.writeFile(destination + ZONE_STREAM, `[ZoneTransfer]\r\nZoneId=${zone}\r\n`, { flag: 'wx' });
  } catch {
    throw new Error('Não foi possível preservar a marca de segurança do ZIP extraído.');
  }
}

async function zipPlan(zip, guard) {
  if (zip.entryCount > ARCHIVE_ENTRIES) throw new Error('O ZIP pode conter até 10 mil itens.');
  const map = new Map();
  const directories = [];
  const members = [];
  let bytes = 0;

  function add(rel, directory, explicit) {
    const key = folded(rel);
    const previous = map.get(key);
    if (previous) {
      if (previous.path !== rel || previous.directory !== directory || (previous.explicit && explicit)) {
        throw new Error('O ZIP contém caminhos duplicados ou incompatíveis.');
      }
      if (explicit) previous.explicit = true;
      return;
    }
    if (map.size >= ARCHIVE_ENTRIES) throw new Error('A extração pode criar até 10 mil itens.');
    map.set(key, { path: rel, directory, explicit });
    if (directory) directories.push(rel);
  }

  try {
    for await (const entry of zip.eachEntry()) {
      guard.check();
      const attributes = entry.externalFileAttributes;
      const mode = (attributes >>> 16) & 0o170000;
      const trailingSlash = entry.fileName.endsWith('/');
      const directory = trailingSlash || mode === 0o040000 || Boolean(attributes & 0x10);
      if (![0, 0o040000, 0o100000].includes(mode) || (attributes & 0x400)
          || (directory && mode === 0o100000)) {
        throw new Error('O ZIP contém um link, redirecionamento ou tipo especial de arquivo.');
      }
      if (entry.generalPurposeBitFlag & 0x41 || ![0, 8].includes(entry.compressionMethod)) {
        throw new Error('O ZIP usa criptografia ou um método de compactação incompatível.');
      }
      if (!Number.isSafeInteger(entry.uncompressedSize) || !Number.isSafeInteger(entry.compressedSize)
          || entry.uncompressedSize < 0 || entry.compressedSize < 0 || entry.compressedSize > ARCHIVE_LIMIT
          || (directory && entry.uncompressedSize !== 0)) {
        throw new Error('O ZIP contém um tamanho de arquivo inválido.');
      }
      if (entry.uncompressedSize > 64 * MiB && entry.uncompressedSize > 1100 * entry.compressedSize) {
        throw new Error('O ZIP excede o limite de expansão permitido.');
      }
      const relative = relativeName(trailingSlash ? entry.fileName.slice(0, -1) : entry.fileName);
      const segments = relative.split('/');
      for (let index = 1; index < segments.length; index += 1) {
        add(segments.slice(0, index).join('/'), true, false);
      }
      add(relative, directory, true);
      if (!directory) {
        bytes += entry.uncompressedSize;
        if (bytes > ARCHIVE_LIMIT) throw new Error('O ZIP excede 1 GB de dados descompactados.');
        members.push({ path: relative, entry });
      }
    }
  } catch (error) {
    if (/file name|absolute path|invalid relative|buffer|central directory|invalid characters|fileName|unexpected|eof/iu.test(error.message)) {
      throw new Error('O ZIP contém um caminho proibido ou uma estrutura inválida.');
    }
    throw error;
  }
  return { directories, members, bytes };
}

async function extractTo(zip, plan, stage, guard, zone) {
  for (const rel of plan.directories) {
    guard.check();
    await files.mkdir(addFile(stage, rel), { mode: 0o700 });
  }
  for (const { path: rel, entry } of plan.members) {
    guard.check();
    let size = 0;
    let checksum = 0;
    const verify = new Transform({
      transform(chunk, encoding, callback) {
        try {
          guard.check();
          size += chunk.length;
          if (size > entry.uncompressedSize) throw new Error('Um arquivo do ZIP excedeu o tamanho declarado.');
          checksum = crc32(chunk, checksum);
          callback(null, chunk);
        } catch (error) {
          callback(error);
        }
      }
    });
    const destination = addFile(stage, rel);
    const input = await zip.openReadStreamPromise(entry);
    await pipeline(input, verify, fs.createWriteStream(destination, { flags: 'wx', mode: 0o600 }));
    if (size !== entry.uncompressedSize || checksum !== entry.crc32) throw new Error('Um arquivo do ZIP falhou na verificação de integridade.');
    await preserveWindowsZone(destination, zone);
  }
}

async function rollbackOwned(owned) {
  for (const { location, identity, directory } of owned.reverse()) {
    try {
      const current = await files.lstat(location, statOptions);
      if (!sameNode(current, identity)) continue;
      if (directory) await files.rmdir(location);
      else await files.unlink(location);
    } catch (error) {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) {
        console.error('Limpeza de uma extração ZIP interrompida:', error.code || error.message);
      }
    }
  }
}

async function publishExtraction(stage, destination, plan, guard) {
  const owned = [];
  const dirs = new Map();
  async function makeDir(location) {
    await files.mkdir(location, { mode: 0o700 });
    const identity = await files.lstat(location, statOptions);
    owned.push({ location, identity, directory: true });
    dirs.set(location, identity);
  }
  async function checkParent(location) {
    const parent = path.dirname(location);
    const identity = dirs.get(parent);
    const stat = await files.lstat(parent, statOptions);
    if (!identity || stat.isSymbolicLink() || !sameNode(stat, identity)) {
      throw new Error('Uma pasta de extração foi substituída durante a operação.');
    }
  }
  try {
    await makeDir(destination);
    for (const rel of plan.directories) {
      guard.check();
      const location = addFile(destination, rel);
      await checkParent(location);
      await makeDir(location);
    }
    for (const { path: rel } of plan.members) {
      guard.check();
      const location = addFile(destination, rel);
      await checkParent(location);
      await publishFile(addFile(stage, rel), location);
      owned.push({ location, identity: await files.lstat(location, statOptions), directory: false });
    }
    guard.check(true);
  } catch (error) {
    await rollbackOwned(owned);
    throw error;
  }
}

function createInventory({ getScope, confirm, assertActive = () => {}, getSignal = () => null }) {
  function operation(scopeId, write, signal) {
    if (write) assertActive();
    const scope = getScope(scopeId, { write });
    const root = scope.path;
    const globalSignal = getSignal();
    let lastCheck = 0;
    const guard = {
      check(force = false) {
        if (globalSignal?.aborted || signal?.aborted) throw new Error('Operação interrompida.');
        if (write) assertActive();
        const now = Date.now();
        if (force || now - lastCheck >= 250) {
          const current = getScope(scopeId, { write });
          if (path.relative(root, current.path) !== '') throw new Error('A pasta autorizada mudou.');
          lastCheck = now;
        }
      }
    };
    return { root, guard };
  }

  async function pack(payload, signal) {
    const output = relativeName(payload.output);
    if (!output.toLowerCase().endsWith('.zip')) throw new Error('Dê ao destino a extensão .zip.');
    const { root, guard } = operation(payload.scopeId, true, signal);
    const parent = await forOutput(root, output);
    const plan = await packPlan(root, payload.paths, output, guard);
    guard.check(true);
    const details = `${output}\n${plan.count} arquivos, ${formatBytes(plan.bytes)} antes da compactação.${previewNames(plan.rows)}`;
    if (!await confirm('Criar este arquivo ZIP?', details)) {
      throw new Error('Ação cancelada.');
    }
    const destination = await verifyParent(root, output, parent, guard);
    await verifySelectedDirectories(root, plan, guard);
    return withStage(destination, async stage => {
      const stageFile = path.join(stage, 'archive.zip');
      await createZip(root, plan, stageFile, guard);
      const created = await files.stat(stageFile);
      await verifySelectedDirectories(root, plan, guard);
      await verifyParent(root, output, destination, guard);
      await publishFile(stageFile, destination.target);
      return { path: output, files: plan.count, bytes: created.size };
    });
  }

  async function unpack(payload, signal) {
    const archive = relativeName(payload.archive);
    const output = relativeName(payload.output);
    if (!archive.toLowerCase().endsWith('.zip')) throw new Error('Selecione um arquivo .zip.');
    const { root, guard } = operation(payload.scopeId, true, signal);
    const parent = await forOutput(root, output);
    return withZip(root, archive, async (zip, verifyZip, archivePath) => {
      const plan = await zipPlan(zip, guard);
      guard.check(true);
      const details = `${archive} → ${output}\n${plan.members.length} arquivos, ${formatBytes(plan.bytes)} descompactados.${previewNames(plan.members)}`;
      if (!await confirm('Extrair este arquivo ZIP?', details)) {
        throw new Error('Ação cancelada.');
      }
      const destination = await verifyParent(root, output, parent, guard);
      await verifyZip();
      const zone = await incomingWindowsZone(archivePath);
      return withStage(destination, async stage => {
        await extractTo(zip, plan, stage, guard, zone);
        await verifyZip();
        await verifyParent(root, output, destination, guard);
        await publishExtraction(stage, destination.target, plan, guard);
        return { path: output, files: plan.members.length, bytes: plan.bytes };
      });
    });
  }

  return {
    async invoke(action, payload = {}, { signal } = {}) {
      try {
        if (action === 'inventory:scan') {
          const { root, guard } = operation(payload.scopeId, false, signal);
          return await scan(root, relativeName(payload.path, true), payload.findDuplicates === true, guard);
        }
        if (action === 'inventory:pack') return await pack(payload, signal);
        if (action === 'inventory:unpack') return await unpack(payload, signal);
        throw new Error('Ação de inventário desconhecida.');
      } catch (error) {
        throw nameError(error);
      }
    }
  };
}

module.exports = { createInventory, parseWindowsZone };
