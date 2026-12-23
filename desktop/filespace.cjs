const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const MAX_CHOICES = 48;
const MAX_TREE = 600;
const MAX_SCAN = 4500;
const MAX_CONTENT_READ = 1024 * 1024;
const MAX_CONTENT_TOTAL = 12 * 1024 * 1024;
const MAX_TRANSFER_BYTES = 2 * 1024 * 1024 * 1024;
const PLAN_MS = 10 * 60 * 1000;
const BUFFER_SIZE = 128 * 1024;
const operations = {
  move: 'Mover arquivos', copy: 'Copiar arquivos', rename: 'Renomear seleção', mkdir: 'Criar pasta',
  write: 'Criar arquivo de texto', quarantine: 'Mover para quarentena', organize: 'Organizar por tipo',
};
const executable = new Set(['.bat', '.cmd', '.com', '.cpl', '.dll', '.exe', '.hta', '.inf', '.jar', '.js', '.jse', '.lnk',
  '.mjs', '.msi', '.msp', '.pif', '.ps1', '.psm1', '.reg', '.scr', '.url', '.vb', '.vbe', '.vbs', '.wsf', '.wsh',
  '.appref-ms', '.desktop', '.sh', '.bash', '.zsh', '.command', '.scf', '.sct', '.library-ms', '.search-ms', '.py', '.pyw']);
const openableFiles = new Set(['.txt', '.md', '.log', '.csv', '.tsv', '.json', '.xml', '.pdf', '.docx', '.xlsx', '.pptx',
  '.odt', '.ods', '.odp', '.rtf', '.jpg', '.jpeg', '.png', '.gif', '.webp', '.tif', '.tiff', '.bmp', '.heic',
  '.mp3', '.wav', '.m4a', '.ogg', '.flac', '.mp4', '.avi', '.mov', '.webm', '.mkv', '.zip']);
const textExtensions = new Set(['.txt', '.md', '.csv', '.tsv', '.json', '.xml', '.html', '.css', '.log', '.ini', '.yaml', '.yml',
  '.py', '.js', '.ts', '.tsx', '.c', '.cpp', '.h', '.cs', '.java', '.sql', '.toml', '.srt', '.rtf', '.svg']);
const protectedName = /^(?:(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(?:\.|$)|\.astras-stage-)/iu;
const idFormat = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const join = (base, name) => base ? `${base}/${name}` : name;
const parent = value => value.slice(0, Math.max(0, value.lastIndexOf('/')));
const base = value => value.slice(value.lastIndexOf('/') + 1);
const comparePath = value => process.platform === 'win32' ? value.toLowerCase() : value;
const samePath = (left, right) => comparePath(left) === comparePath(right);
const folded = value => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR');
const extension = value => path.posix.extname(value).toLowerCase();

function segment(value) {
  if (typeof value !== 'string' || !value || value.length > 255 || value === '.' || value === '..' ||
      /[<>:"/\\|?*\x00-\x1f\x7f]/u.test(value) || /[ .]$/u.test(value) || protectedName.test(value)) {
    throw new Error('Use um nome válido de arquivo ou pasta, sem separadores ou nomes reservados.');
  }
  return value;
}

function relative(value, allowEmpty = true) {
  if ((value === '' || value === undefined) && allowEmpty) return '';
  if (typeof value !== 'string' || value.length > 1024) throw new Error('Caminho relativo inválido.');
  return value.replaceAll('\\', '/').split('/').map(segment).join('/');
}

function stamp(stat) {
  return { device: String(stat.dev), inode: String(stat.ino), size: Number(stat.size), links: Number(stat.nlink),
    modified: String(stat.mtimeNs), changed: String(stat.ctimeNs) };
}

function sameIdentity(a, b) {
  return a.device === b.device && a.inode === b.inode;
}

function sameStamp(a, b, renamed = false) {
  return sameIdentity(a, b) && a.size === b.size && a.links === b.links && a.modified === b.modified &&
    (renamed || a.changed === b.changed);
}

function sameSnapshot(a, b, renamed = false) {
  return a && b && a.nodes.length === b.nodes.length && a.nodes.every((node, index) => {
    const other = b.nodes[index];
    return node.tail === other.tail && node.kind === other.kind && sameStamp(node.stamp, other.stamp, renamed && index === 0);
  });
}

function differentPathError() { return new Error('O arquivo ou a pasta mudou desde a revisão. Prepare um novo plano.'); }
function missing(error) { return error && error.code === 'ENOENT'; }

async function validatedRoot(folder) {
  const absolute = path.resolve(folder);
  const stat = await fs.lstat(absolute, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink() || !samePath(await fs.realpath(absolute), absolute)) {
    throw new Error('A raiz autorizada não está disponível como pasta regular.');
  }
  return { absolute, stamp: stamp(stat) };
}

async function inspect(root, pathname, { absent = false, internal = false } = {}) {
  const parts = pathname ? pathname.split('/') : [];
  for (let index = 0; index < parts.length; index++) {
    if (!internal || !parts[index].startsWith('.astras-stage-')) segment(parts[index]);
  }
  let absolute = root.absolute;
  let current = await fs.lstat(absolute, { bigint: true });
  if (!current.isDirectory() || current.isSymbolicLink() || !sameIdentity(root.stamp, stamp(current)) ||
      !samePath(await fs.realpath(absolute), absolute)) throw new Error('A pasta autorizada mudou.');
  for (let index = 0; index < parts.length; index++) {
    absolute = path.join(absolute, parts[index]);
    try { current = await fs.lstat(absolute, { bigint: true }); }
    catch (error) { if (absent && missing(error) && index === parts.length - 1) return null; throw error; }
    const directory = current.isDirectory();
    if (current.isSymbolicLink() || (!directory && (!current.isFile() || current.nlink !== 1n)) ||
        String(current.dev) !== root.stamp.device || !samePath(await fs.realpath(absolute), absolute)) {
      throw new Error('O item usa um vínculo ou tipo de arquivo incompatível com esta operação.');
    }
    if (index < parts.length - 1 && !directory) throw new Error('Um componente do caminho não é uma pasta.');
  }
  return { absolute, stat: current, stamp: stamp(current), kind: current.isDirectory() ? 'directory' : 'file' };
}

function entryDto(relativePath, item) {
  const name = base(relativePath);
  const size = item.kind === 'file' ? Number(item.stat.size) : 0;
  const modified = item.stat.mtime.toISOString();
  return { name, path: relativePath, kind: item.kind, type: item.kind, size, bytes: size, modified, modifiedAt: modified,
    extension: item.kind === 'file' ? extension(name) : '' };
}

async function* enumerate(absolute) {
  const dir = await fs.opendir(absolute);
  for await (const entry of dir) yield entry.name;
}

async function snapshot(root, relativePath, check, options) {
  const nodes = [];
  let size = 0;
  async function visit(tail) {
    check();
    if (nodes.length >= MAX_TREE) throw new Error(`Selecione uma pasta com até ${MAX_TREE} itens por operação.`);
    const item = await inspect(root, join(relativePath, tail).replace(/\/$/, ''), options);
    nodes.push({ tail, kind: item.kind, stamp: item.stamp });
    if (item.kind === 'file') size += item.stamp.size;
    else {
      const names = [];
      for await (const name of enumerate(item.absolute)) {
        if (names.length >= MAX_TREE) throw new Error(`Selecione uma pasta com até ${MAX_TREE} itens por operação.`);
        names.push(name);
      }
      names.sort();
      for (const name of names) await visit(join(tail, name));
    }
  }
  await visit('');
  return { kind: nodes[0].kind, size, nodes };
}

async function openChecked(root, name, expected) {
  const source = await inspect(root, name);
  if (source.kind !== 'file' || !sameStamp(source.stamp, expected)) throw differentPathError();
  const handle = await fs.open(source.absolute, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const opened = await handle.stat({ bigint: true });
    if (!opened.isFile() || !sameStamp(stamp(opened), expected)) throw differentPathError();
    return { handle, source };
  } catch (error) { await handle.close(); throw error; }
}

async function absentTarget(root, relativePath, internal = false) {
  const directory = await inspect(root, parent(relativePath), { internal });
  if (directory.kind !== 'directory') throw new Error('Selecione uma pasta de destino.');
  if (await inspect(root, relativePath, { absent: true, internal })) throw new Error(`O destino já existe: ${relativePath}`);
  return path.join(directory.absolute, base(relativePath));
}

async function copyBytes(fromRoot, from, expected, handle, check) {
  const { handle: original, source } = await openChecked(fromRoot, from, expected);
  const chunk = Buffer.allocUnsafe(BUFFER_SIZE);
  try {
    let offset = 0;
    while (offset < expected.size) {
      check();
      const { bytesRead } = await original.read(chunk, 0, Math.min(chunk.length, expected.size - offset), offset);
      if (!bytesRead) throw differentPathError();
      let written = 0;
      while (written < bytesRead) {
        const { bytesWritten } = await handle.write(chunk, written, bytesRead - written, offset + written);
        if (!bytesWritten) throw new Error('Não foi possível concluir a gravação.');
        written += bytesWritten;
      }
      offset += bytesRead;
    }
    if (!sameStamp(stamp(await original.stat({ bigint: true })), expected)) throw differentPathError();
    await handle.utimes(source.stat.atime, source.stat.mtime);
  } finally { await original.close(); }
}

async function writeStagedFile(absolute, acquired, write) {
  const handle = await fs.open(absolute, 'wx', 0o600);
  acquired();
  try { await write(handle); await handle.sync(); }
  finally { await handle.close(); }
}

async function copyStagedFile(from, source, expected, absolute, acquired, check) {
  if (process.platform !== 'win32') {
    return writeStagedFile(absolute, acquired, handle => copyBytes(from, source, expected, handle, check));
  }
  // CopyFileW preserves NTFS streams, including Windows' download provenance.
  const original = await openChecked(from, source, expected);
  try {
    check();
    await fs.copyFile(original.source.absolute, absolute, constants.COPYFILE_EXCL);
    acquired();
    const current = await inspect(from, source);
    if (!sameStamp(current.stamp, expected) || !sameStamp(stamp(await original.handle.stat({ bigint: true })), expected)) {
      throw differentPathError();
    }
    const staged = await fs.open(absolute, 'r+').catch(error => {
      if (['EACCES', 'EPERM'].includes(error.code) && (original.source.stat.mode & 0o222n) === 0n) return null;
      throw error;
    });
    if (staged) {
      try { await staged.sync(); }
      finally { await staged.close(); }
    }
    check();
  } finally { await original.handle.close(); }
}

async function stageFile(toRoot, to, token, check, write, beforePublish) {
  const target = await absentTarget(toRoot, to);
  const tempName = join(parent(to), `.astras-stage-${token}`);
  const temp = await absentTarget(toRoot, tempName, true);
  let owned = false;
  try {
    await write(temp, () => { owned = true; });
    check();
    const ready = await inspect(toRoot, tempName, { internal: true });
    await beforePublish(ready.stamp);
    if (!samePath(await absentTarget(toRoot, to), target)) throw differentPathError();
    check();
    try { await fs.link(temp, target); }
    catch (error) {
      if (['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV'].includes(error.code)) {
        throw new Error('O volume de destino não permite publicação atômica de arquivos. Use um volume NTFS.');
      }
      throw error;
    }
  } finally {
    if (owned) await fs.unlink(temp).catch(error => { if (!missing(error)) throw error; });
  }
}

function category(value) {
  const ext = extension(value);
  if (/^\.(png|jpe?g|gif|webp|bmp|svg|heic|tiff?)$/i.test(ext)) return 'Imagens';
  if (/^\.(mp4|webm|mov|avi|mkv|wmv)$/i.test(ext)) return 'Vídeos';
  if (/^\.(mp3|ogg|wav|flac|aac|m4a)$/i.test(ext)) return 'Áudio';
  if (/^\.(pdf|docx?|odt|txt|md|rtf|xlsx?|ods|pptx?|odp|csv)$/i.test(ext)) return 'Documentos';
  if (/^\.(zip|7z|rar|gz|tar)$/i.test(ext)) return 'Compactados';
  return 'Outros';
}

function dateLimit(value, upper = false) {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || value.length > 40) throw new Error('Data de busca inválida.');
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw new Error('Data de busca inválida.');
  return time + (upper && /^\d{4}-\d{2}-\d{2}$/.test(value) ? 86_399_999 : 0);
}

function bytesLimit(value) {
  if (value === undefined || value === '') return undefined;
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Tamanho de busca inválido.');
  return value;
}

function textLimit(value, max) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > max) throw new Error('Filtro de busca inválido.');
  return value.trim();
}

function textEncoding(buffer) {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return 'utf-16le';
  if (buffer[0] === 0xfe && buffer[1] === 0xff) return 'utf-16be';
  return 'utf-8';
}

function createFilespace({ dataDir, getScope, confirm, shell, assertActive }) {
  const journalDir = path.join(dataDir, 'filespace-history');
  const quarantined = path.join(dataDir, 'filespace-quarantine');
  const plans = new Map();
  let mutations = Promise.resolve();
  let disposed = false;

  function checkFor(signal) {
    return () => {
      if (disposed) throw new Error('O gerenciador de arquivos foi encerrado.');
      signal?.throwIfAborted();
      assertActive?.();
    };
  }

  async function scope(id, write = false) {
    if (typeof id !== 'string' || !id || id.length > 160) throw new Error('Selecione uma pasta autorizada.');
    const granted = await getScope(id, { write });
    if (!granted || !path.isAbsolute(granted.path)) throw new Error('Pasta não autorizada.');
    return { ...await validatedRoot(granted.path), id, label: granted.label || path.basename(granted.path), access: granted.access };
  }

  function bindRoot(root, saved) {
    if (!samePath(root.absolute, saved.absolute) || !sameIdentity(root.stamp, saved.stamp)) throw differentPathError();
    return root;
  }

  async function privateRoot() {
    await fs.mkdir(quarantined, { recursive: true, mode: 0o700 });
    return validatedRoot(quarantined);
  }

  async function list(payload, context, recursive = false) {
    const check = checkFor(context.signal);
    check();
    const root = await scope(payload.scopeId);
    const directoryPath = relative(payload.path);
    const dir = await inspect(root, directoryPath);
    if (dir.kind !== 'directory') throw new Error('Selecione uma pasta para explorar.');
    const limit = Number.isSafeInteger(payload.limit) ? Math.max(1, Math.min(payload.limit, 250)) : 200;
    const query = folded(textLimit(payload.query, 180));
    const content = folded(textLimit(payload.content, 180));
    const ext = textLimit(payload.extension, 45).toLowerCase().split(/[ ,;]+/).filter(Boolean).map(value => value.startsWith('.') ? value : `.${value}`);
    const start = dateLimit(payload.modifiedFrom ?? payload.modifiedAfter);
    const end = dateLimit(payload.modifiedTo ?? payload.modifiedBefore, true);
    const min = bytesLimit(payload.minBytes);
    const max = bytesLimit(payload.maxBytes);
    if ((min !== undefined && max !== undefined && min > max) || (start !== undefined && end !== undefined && start > end)) {
      throw new Error('O intervalo de busca está invertido.');
    }
    const queue = [directoryPath];
    const entries = [];
    let scanned = 0;
    let skipped = 0;
    let contentRead = 0;
    let truncated = false;
    while (queue.length && !truncated) {
      const current = queue.shift();
      try {
        const folder = await inspect(root, current);
        for await (const name of enumerate(folder.absolute)) {
          check();
          if (++scanned > MAX_SCAN || entries.length >= limit) { truncated = true; break; }
          const candidate = join(current, name);
          let item;
          try { item = await inspect(root, candidate); }
          catch { skipped++; continue; }
          const dto = entryDto(candidate, item);
          if (recursive && item.kind === 'directory') queue.push(candidate);
          const modified = item.stat.mtime.getTime();
          if ((query && !folded(name).includes(query)) || (ext.length && !ext.includes(dto.extension)) ||
              (start !== undefined && modified < start) || (end !== undefined && modified > end) ||
              (min !== undefined && (dto.kind !== 'file' || dto.size < min)) ||
              (max !== undefined && (dto.kind !== 'file' || dto.size > max))) continue;
          if (content) {
            if (dto.kind !== 'file' || !textExtensions.has(dto.extension)) continue;
            if (dto.size > MAX_CONTENT_READ || contentRead + dto.size > MAX_CONTENT_TOTAL) { skipped++; continue; }
            try {
              const { handle } = await openChecked(root, candidate, item.stamp);
              try {
                const bytes = Buffer.allocUnsafe(dto.size);
                let count = 0;
                while (count < dto.size) {
                  check();
                  const { bytesRead } = await handle.read(bytes, count, dto.size - count, count);
                  if (!bytesRead) break;
                  count += bytesRead;
                }
                contentRead += count;
                if (!sameStamp(stamp(await handle.stat({ bigint: true })), item.stamp)) continue;
                const sample = bytes.subarray(0, count);
                const text = new TextDecoder(textEncoding(sample), { fatal: true }).decode(sample);
                if (!folded(text).includes(content)) continue;
              } finally { await handle.close(); }
            } catch { skipped++; continue; }
          }
          entries.push(dto);
        }
      } catch (error) {
        check();
        if (samePath(current, directoryPath)) throw error;
        skipped++;
      }
    }
    bindRoot(await scope(payload.scopeId), root);
    check();
    entries.sort((a, b) => Number(b.kind === 'directory') - Number(a.kind === 'directory') || a.path.localeCompare(b.path, 'pt-BR'));
    return { path: directoryPath, parent: directoryPath ? parent(directoryPath) : null, entries,
      truncated: truncated || Boolean(content && skipped), scanned: Math.min(scanned, MAX_SCAN), skipped };
  }

  function publicItems(items) {
    return items.map(item => ({ source: item.source, target: item.displayTarget ?? item.target, from: item.source,
      to: item.displayTarget ?? item.target, kind: item.snapshot?.kind ?? item.kind, size: item.snapshot?.size ?? 0,
      ...(item.error && { error: item.error }) }));
  }

  function publicRecord(record) {
    const available = record.status !== 'restored' && record.items.some(item => ['done', 'published', 'prepared'].includes(item.state));
    return { id: record.id, scopeId: record.scopeId, scopeLabel: record.scopeLabel, operation: record.operation,
      kind: record.operation, label: operations[record.operation], status: record.status, count: record.items.length,
      createdAt: record.createdAt, restoreAvailable: available, canRestore: available, items: publicItems(record.items) };
  }

  async function saveRecord(record) {
    await fs.mkdir(journalDir, { recursive: true, mode: 0o700 });
    const file = path.join(journalDir, `${record.id}.json`);
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      const handle = await fs.open(temp, 'wx', 0o600);
      try { await handle.writeFile(JSON.stringify(record)); await handle.sync(); }
      finally { await handle.close(); }
      await fs.rename(temp, file);
    } finally { await fs.unlink(temp).catch(error => { if (!missing(error)) throw error; }); }
  }

  async function readRecord(id) {
    if (typeof id !== 'string' || !idFormat.test(id)) throw new Error('Registro de arquivo inválido.');
    const record = JSON.parse(await fs.readFile(path.join(journalDir, `${id}.json`), 'utf8'));
    if (record.id !== id || !Object.hasOwn(operations, record.operation) || !Array.isArray(record.items)) {
      throw new Error('Registro de arquivo indisponível.');
    }
    return record;
  }

  function serial(action) {
    const operation = mutations.catch(() => {}).then(action);
    mutations = operation;
    return operation;
  }

  async function createPlan(payload, context, remember = true) {
    const check = checkFor(context.signal);
    check();
    const operation = payload.operation ?? payload.kind;
    if (!Object.hasOwn(operations, operation)) throw new Error('Operação de arquivos desconhecida.');
    if (payload.destinationScopeId && !['move', 'copy'].includes(operation)) throw new Error('Esta operação aceita apenas a pasta autorizada atual.');
    const sourceScope = await scope(payload.scopeId, operation !== 'copy' || !payload.destinationScopeId || payload.destinationScopeId === payload.scopeId);
    const targetScope = payload.destinationScopeId && ['move', 'copy'].includes(operation)
      ? await scope(payload.destinationScopeId, true) : sourceScope;
    const id = randomUUID();
    const expiresAt = Date.now() + PLAN_MS;
    const items = [];
    const skipped = [];
    const selected = payload.paths ?? (payload.source === undefined ? [] : [payload.source]);
    if (!Array.isArray(selected) || selected.length > MAX_CHOICES) throw new Error(`Selecione até ${MAX_CHOICES} itens.`);
    const sources = [...new Map(selected.map(value => {
      const normal = relative(value, false);
      return [comparePath(normal), normal];
    })).values()];
    if (sources.some((name, i) => sources.some((other, j) => i !== j && comparePath(name).startsWith(`${comparePath(other)}/`)))) {
      throw new Error('Selecione a pasta ou seus itens internos separadamente.');
    }
    let content;
    if (['write', 'mkdir'].includes(operation)) {
      const dest = relative(payload.destination ?? payload.path);
      const target = join(dest, segment(payload.name));
      const targetParent = await inspect(targetScope, dest);
      await absentTarget(targetScope, target);
      if (operation === 'write') {
        if (typeof payload.content !== 'string' || Buffer.byteLength(payload.content) > 512 * 1024 || executable.has(extension(target))) {
          throw new Error('Use texto de até 512 KiB e uma extensão que não execute programas.');
        }
        content = payload.content;
      }
      items.push({ source: null, target, kind: operation === 'mkdir' ? 'directory' : 'file', parentStamp: targetParent.stamp, state: 'pending' });
    } else {
      if (operation === 'organize' && !sources.length) throw new Error('Selecione os arquivos que deseja organizar.');
      const prefix = operation === 'rename' && payload.prefix !== undefined ? segment(payload.prefix) : null;
      if (!sources.length || (operation === 'rename' && sources.length !== 1 && !prefix)) throw new Error('Seleção inválida para essa operação.');
      const dest = relative(payload.destination ?? payload.path);
      const taken = new Set();
      const directories = new Set();
      for (const [index, source] of sources.entries()) {
        check();
        const sourceSnapshot = await snapshot(sourceScope, source, check);
        let target = operation === 'quarantine' ? `${id}/${String(items.length).padStart(3, '0')}` : join(dest, base(source));
        if (operation === 'rename') {
          const suffix = sourceSnapshot.kind === 'file' ? path.posix.extname(base(source)) : '';
          const newName = prefix ? `${prefix}-${String(index + 1).padStart(2, '0')}${suffix}` : payload.name ?? payload.destination;
          target = join(parent(source), segment(newName));
        }
        if (operation === 'organize') {
          if (sourceSnapshot.kind !== 'file') { skipped.push({ path: source, reason: 'Selecione arquivos individuais para organizar por tipo.' }); continue; }
          target = join(join(dest, category(source)), base(source));
        }
        const sourceAbsolute = path.join(sourceScope.absolute, source);
        const targetAbsolute = path.join(targetScope.absolute, target);
        if (operation !== 'quarantine' && (samePath(sourceAbsolute, targetAbsolute) ||
          comparePath(targetAbsolute).startsWith(comparePath(sourceAbsolute) + path.sep))) {
          if (operation === 'organize') { skipped.push({ path: source, reason: 'O arquivo já está no local calculado.' }); continue; }
          throw new Error('O destino coincide com a origem ou está dentro dela.');
        }
        if (taken.has(comparePath(target))) throw new Error(`Os itens selecionados colidem no destino ${target}.`);
        taken.add(comparePath(target));
        let parentStamp;
        if (operation === 'organize') {
          const existing = await inspect(targetScope, parent(target), { absent: true });
          if (!existing && !directories.has(parent(target))) {
            const container = await inspect(targetScope, dest);
            items.push({ source: null, target: parent(target), kind: 'directory', parentStamp: container.stamp, state: 'pending' });
            directories.add(parent(target));
          } else if (existing) parentStamp = existing.stamp;
        }
        if (operation !== 'quarantine' && (operation !== 'organize' || parentStamp)) {
          await absentTarget(targetScope, target);
          parentStamp = (await inspect(targetScope, parent(target))).stamp;
        }
        if (sourceSnapshot.size > MAX_TRANSFER_BYTES && (operation === 'copy' || sourceSnapshot.kind === 'file')) {
          throw new Error('Selecione um item de até 2 GiB para transferir.');
        }
        items.push({ source, target, displayTarget: operation === 'quarantine' ? `Quarentena · ${base(source)}` : undefined,
          snapshot: sourceSnapshot, parentStamp, state: 'pending' });
      }
    }
    if (!items.length) throw new Error('Nenhum item válido para executar.');
    bindRoot(await scope(sourceScope.id, operation !== 'copy' || targetScope.id === sourceScope.id), sourceScope);
    bindRoot(await scope(targetScope.id, true), targetScope);
    const planned = { id, scopeId: sourceScope.id, scopeLabel: sourceScope.label, root: sourceScope,
      targetScopeId: targetScope.id, destinationRoot: targetScope, operation, items, skipped, expiresAt, content };
    if (remember) {
      for (const [key, value] of plans) if (value.expiresAt <= Date.now()) plans.delete(key);
      if (plans.size >= 48) plans.delete(plans.keys().next().value);
      plans.set(id, planned);
    }
    return planned;
  }

  async function operationRoots(record) {
    const from = bindRoot(await scope(record.scopeId, record.operation !== 'copy' || record.targetScopeId === record.scopeId), record.root);
    const selectedTarget = bindRoot(await scope(record.targetScopeId, true), record.destinationRoot);
    return { from, to: record.operation === 'quarantine' ? await privateRoot() : selectedTarget };
  }

  async function privateFolder(id) {
    const root = await privateRoot();
    const folder = await inspect(root, id, { absent: true });
    if (!folder) await fs.mkdir(path.join(root.absolute, id), { mode: 0o700 });
    else if (folder.kind !== 'directory') throw new Error('A quarentena está indisponível.');
    return root;
  }

  async function verifiedDestination(root, item) {
    const directory = await inspect(root, parent(item.target));
    if (directory.kind !== 'directory' || (item.parentStamp && !sameIdentity(item.parentStamp, directory.stamp))) throw differentPathError();
    return absentTarget(root, item.target);
  }

  async function checkPlan(record, check) {
    const { from, to } = await operationRoots(record);
    const scheduledFolders = new Set();
    for (const item of record.items) {
      check();
      if (item.source && !sameSnapshot(item.snapshot, await snapshot(from, item.source, check))) throw differentPathError();
      if (record.operation === 'quarantine') {
        if (item.snapshot.kind === 'directory' && from.stamp.device !== to.stamp.device) {
          throw new Error('Para retirar uma pasta de outro volume, abra-a e envie os arquivos à quarentena individualmente.');
        }
      } else if (!scheduledFolders.has(parent(item.target))) await verifiedDestination(to, item);
      if (item.kind === 'directory' && !item.source) scheduledFolders.add(item.target);
      if (item.source && item.snapshot.kind === 'directory' && record.operation !== 'copy' && from.stamp.device !== to.stamp.device) {
        throw new Error('Para mover pastas entre volumes, copie a pasta ou selecione seus arquivos individualmente.');
      }
    }
  }

  async function copyTree(from, source, expected, to, target, token, check, remember) {
    const destination = await absentTarget(to, target);
    const stage = join(parent(target), `.astras-stage-${token}`);
    const stagingPath = await absentTarget(to, stage, true);
    await fs.mkdir(stagingPath, { mode: 0o700 });
    const created = [{ pathname: stage, directory: true }];
    let published = false;
    try {
      for (const node of expected.nodes.slice(1)) {
        check();
        const pathname = join(stage, node.tail);
        const output = await absentTarget(to, pathname, true);
        if (node.kind === 'directory') {
          await fs.mkdir(output, { mode: 0o700 });
          created.push({ pathname, directory: true });
        } else {
          await copyStagedFile(from, join(source, node.tail), node.stamp, output,
            () => created.push({ pathname, directory: false }), check);
        }
      }
      if (!sameSnapshot(expected, await snapshot(from, source, check))) throw differentPathError();
      const staged = await inspect(to, stage, { internal: true });
      await remember(staged.stamp);
      if (!samePath(await absentTarget(to, target), destination)) throw differentPathError();
      check();
      await fs.rename(stagingPath, destination);
      published = true;
    } finally {
      if (!published) {
        for (const entry of created.reverse()) {
          try {
            const owned = await inspect(to, entry.pathname, { absent: true, internal: true });
            if (owned) await (entry.directory ? fs.rmdir(owned.absolute) : fs.unlink(owned.absolute));
          } catch { /* A replaced or nonempty staging path is preserved. */ }
        }
      }
    }
  }

  async function relocate(from, source, expected, to, target, token, check, beforePublish, afterPublish, move = true) {
    if (expected.kind === 'directory') {
      if (move) {
        const original = await inspect(from, source);
        if (!sameSnapshot(expected, await snapshot(from, source, check))) throw differentPathError();
        if (from.stamp.device !== to.stamp.device) throw new Error('A pasta está em outro volume.');
        await beforePublish(original.stamp);
        const destination = await absentTarget(to, target);
        check();
        await fs.rename(original.absolute, destination);
      } else await copyTree(from, source, expected, to, target, token, check, beforePublish);
      const resulting = await snapshot(to, target, () => {});
      await afterPublish(resulting);
      return resulting;
    }
    await stageFile(to, target, token, check,
      (absolute, acquired) => copyStagedFile(from, source, expected.nodes[0].stamp, absolute, acquired, check), beforePublish);
    const resulting = await snapshot(to, target, () => {});
    await afterPublish(resulting);
    if (move) {
      check();
      const origin = await inspect(from, source);
      if (!sameStamp(origin.stamp, expected.nodes[0].stamp) ||
          !sameSnapshot(resulting, await snapshot(to, target, check))) throw differentPathError();
      check();
      await fs.unlink(origin.absolute);
    }
    return resulting;
  }

  async function runItem(record, item, index, content, check) {
    const { from, to } = await operationRoots(record);
    const token = `${record.id}-${index}`;
    const beforePublish = async fingerprint => {
      item.prepared = fingerprint;
      item.state = 'prepared';
      await saveRecord(record);
    };
    const afterPublish = async output => {
      item.output = output;
      item.state = 'published';
      await saveRecord(record);
    };
    if (record.operation === 'quarantine') await privateFolder(record.id);
    else await verifiedDestination(to, item);
    if (item.source) {
      if (!sameSnapshot(item.snapshot, await snapshot(from, item.source, check))) throw differentPathError();
      await relocate(from, item.source, item.snapshot, to, item.target, token, check, beforePublish,
        afterPublish, record.operation !== 'copy');
    } else if (item.kind === 'directory') {
      const destination = await absentTarget(to, item.target);
      check();
      await fs.mkdir(destination, { mode: 0o700 });
      await afterPublish(await snapshot(to, item.target, () => {}));
    } else {
      await stageFile(to, item.target, token, check,
        (absolute, acquired) => writeStagedFile(absolute, acquired, handle => handle.writeFile(content, 'utf8')), beforePublish);
      await afterPublish(await snapshot(to, item.target, () => {}));
    }
    item.state = 'done';
    await saveRecord(record);
  }

  async function commitPlan(planned, context) {
    const check = checkFor(context.signal);
    check();
    if (planned.expiresAt <= Date.now()) throw new Error('O plano expirou. Prepare novamente.');
    await checkPlan(planned, check);
    const { content, expiresAt, skipped, ...record } = planned;
    record.createdAt = new Date().toISOString();
    record.status = 'running';
    await saveRecord(record);
    let failure;
    for (const [index, item] of record.items.entries()) {
      try {
        check();
        await runItem(record, item, index, content, check);
      } catch (error) {
        item.error = error.message;
        if (item.state === 'pending') item.state = 'failed';
        failure = error;
        break;
      }
    }
    const performed = record.items.filter(item => ['done', 'published', 'prepared'].includes(item.state)).length;
    record.status = failure ? (performed ? 'partial' : 'failed') : 'completed';
    await saveRecord(record);
    if (failure && !performed) throw failure;
    return publicRecord(record);
  }

  function planDto(plan) {
    const items = publicItems(plan.items);
    return { id: plan.id, scopeId: plan.scopeId, operation: plan.operation, kind: plan.operation, items, steps: items,
      skipped: plan.skipped, summary: operations[plan.operation], expiresAt: new Date(plan.expiresAt).toISOString() };
  }

  async function ask(title, detail) {
    if (typeof confirm !== 'function' || !await confirm(title, detail)) throw new Error('Ação cancelada.');
  }

  async function commit(payload, context) {
    const id = payload.planId ?? payload.id;
    const planned = plans.get(id);
    if (!planned || planned.expiresAt <= Date.now()) throw new Error('Plano inexistente ou vencido. Prepare novamente.');
    plans.delete(id);
    const lines = publicItems(planned.items).map(item => item.source
      ? `${item.source} → ${item.target}` : item.target);
    const rootSuffix = planned.targetScopeId !== planned.scopeId ? `\nDestino autorizado: ${planned.destinationRoot.label}.` : '';
    await ask(`${operations[planned.operation]}?`, `Pasta autorizada: ${planned.scopeLabel}.${rootSuffix}\n${lines.slice(0, 10).join('\n')}${lines.length > 10 ? `\nE mais ${lines.length - 10} itens listados no plano.` : ''}`);
    return serial(() => commitPlan(planned, context));
  }

  async function recoverPrepared(root, item, token, check) {
    if (item.output) return item.output;
    if (!item.prepared) return null;
    const targetParent = await inspect(root, parent(item.target));
    const targetPath = path.join(targetParent.absolute, base(item.target));
    let raw;
    try { raw = await fs.lstat(targetPath, { bigint: true }); } catch (error) { if (missing(error)) return null; throw error; }
    if (raw.isSymbolicLink() || !sameIdentity(stamp(raw), item.prepared)) throw differentPathError();
    if (raw.isFile() && raw.nlink === 2n) {
      const temp = path.join(targetParent.absolute, `.astras-stage-${token}`);
      const stagingStat = await fs.lstat(temp, { bigint: true });
      if (!stagingStat.isFile() || stagingStat.isSymbolicLink() || !sameIdentity(stamp(stagingStat), item.prepared)) throw differentPathError();
      check();
      await fs.unlink(temp);
    }
    return snapshot(root, item.target, check);
  }

  async function undoItem(record, item, index, check) {
    const { from, to } = await operationRoots(record);
    const token = `${record.id}-${index}`;
    const output = await recoverPrepared(to, item, token, check);
    if (!output) return;
    const actual = await snapshot(to, item.target, check);
    if (!item.source && item.kind === 'directory') {
      if (actual.nodes.length !== 1 || !sameIdentity(actual.nodes[0].stamp, output.nodes[0].stamp)) throw differentPathError();
    } else if (!sameSnapshot(output, actual)) throw differentPathError();
    const quarantine = await privateFolder(record.id);
    const hold = `${record.id}/restaurado-${index}`;
    let destinationRoot = quarantine;
    let target = hold;
    if (item.source && record.operation !== 'copy') {
      const remains = await inspect(from, item.source, { absent: true });
      if (!remains) { destinationRoot = from; target = item.source; }
      else if (item.state !== 'done' && sameSnapshot(item.snapshot, await snapshot(from, item.source, check))) {
        // A stopped move published a second copy. Keep that copy in quarantine.
      } else if (item.restorePrepared && sameIdentity(remains.stamp, item.restorePrepared)) {
        // A stopped restore published the original first. Keep the remaining copy in quarantine.
      } else throw new Error(`O caminho original já existe: ${item.source}`);
    }
    if (actual.kind === 'directory' && to.stamp.device !== destinationRoot.stamp.device) {
      if (!item.source && item.kind === 'directory' && actual.nodes.length === 1) {
        // An empty folder contains no user data and can be recreated from its journal entry.
        const verified = await inspect(to, item.target);
        if (!sameIdentity(verified.stamp, actual.nodes[0].stamp)) throw differentPathError();
        check();
        await fs.rmdir(verified.absolute);
        return;
      }
      throw new Error('A pasta está em outro volume e precisa ser restaurada manualmente.');
    }
    const prepare = async fingerprint => { item.restorePrepared = fingerprint; await saveRecord(record); };
    const finalize = async value => { item.restoreOutput = value; await saveRecord(record); };
    await relocate(to, item.target, actual, destinationRoot, target, `${token}-restore`, check, prepare, finalize);
  }

  async function restore(payload, context) {
    const initial = await readRecord(payload.id);
    if (payload.scopeId && initial.scopeId !== payload.scopeId) throw new Error('O registro pertence a outra pasta.');
    if (!publicRecord(initial).canRestore) throw new Error('Este registro não tem itens para restaurar.');
    const check = checkFor(context.signal);
    check();
    await operationRoots(initial);
    await ask('Restaurar operação de arquivos?', `${operations[initial.operation]} em ${initial.scopeLabel}. O A.S.T.R.A.S. não sobrescreve arquivos existentes.`);
    return serial(async () => {
      const record = await readRecord(initial.id);
      check();
      if (!publicRecord(record).canRestore) throw new Error('Este registro já foi restaurado.');
      let restored = 0;
      let failure;
      for (let index = record.items.length - 1; index >= 0; index--) {
        const item = record.items[index];
        if (!['done', 'published', 'prepared'].includes(item.state)) continue;
        try {
          check();
          await undoItem(record, item, index, check);
          item.state = 'restored';
          delete item.error;
          restored++;
          await saveRecord(record);
        } catch (error) {
          item.error = error.message;
          failure ??= error;
          break;
        }
      }
      record.status = failure ? 'partial' : 'restored';
      await saveRecord(record);
      if (failure && !restored) throw failure;
      return publicRecord(record);
    });
  }

  async function history(payload, context) {
    const check = checkFor(context.signal);
    check();
    if (payload.scopeId) await scope(payload.scopeId);
    let names;
    try { names = await fs.readdir(journalDir); }
    catch (error) { if (missing(error)) return { entries: [] }; throw error; }
    const candidates = [];
    for (const name of names) {
      if (!name.endsWith('.json') || !idFormat.test(name.slice(0, -5))) continue;
      const stat = await fs.stat(path.join(journalDir, name)).catch(() => null);
      if (stat?.isFile()) candidates.push({ id: name.slice(0, -5), modified: stat.mtimeMs });
    }
    candidates.sort((a, b) => b.modified - a.modified);
    const entries = [];
    for (const { id } of candidates.slice(0, 200)) {
      check();
      try {
        const record = await readRecord(id);
        if (payload.scopeId && payload.scopeId !== record.scopeId) continue;
        await scope(record.scopeId);
        if (record.targetScopeId !== record.scopeId) await scope(record.targetScopeId);
        entries.push(publicRecord(record));
        if (entries.length >= 100) break;
      } catch { /* An unavailable or revoked root is not shown. */ }
    }
    return { entries };
  }

  async function invoke(action, payload = {}, context = {}) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Solicitação de arquivos inválida.');
    if (action === 'filespace:list') return list(payload, context);
    if (action === 'filespace:search') return list(payload, context, true);
    if (action === 'filespace:plan') return planDto(await createPlan(payload, context));
    if (action === 'filespace:commit') return commit(payload, context);
    if (action === 'filespace:history') return history(payload, context);
    if (action === 'filespace:restore') return restore(payload, context);
    if (action === 'filespace:open') {
      const check = checkFor(context.signal);
      check();
      const root = await scope(payload.scopeId);
      const name = relative(payload.path);
      const item = await inspect(root, name);
      if (item.kind === 'file' && !openableFiles.has(extension(name))) throw new Error('Abra este tipo de arquivo pelo Explorador do Windows.');
      if (!shell?.openPath) throw new Error('O Explorador de Arquivos está indisponível.');
      bindRoot(await scope(root.id), root);
      if (!sameStamp(item.stamp, (await inspect(root, name)).stamp)) throw differentPathError();
      check();
      const failure = await shell.openPath(item.absolute);
      if (failure) throw new Error('O Windows não conseguiu abrir esse item.');
      return { opened: true, path: name };
    }
    throw new Error('Operação de arquivos indisponível.');
  }

  async function executeAuthorized(payload, context = {}) {
    if (payload?.operation !== 'mkdir' || payload.destination || payload.destinationScopeId || payload.path || payload.paths) {
      throw new Error('Esta operação requer revisão e autorização no painel de arquivos.');
    }
    const planned = await createPlan({ scopeId: payload.scopeId, operation: 'mkdir', name: payload.name }, context, false);
    const result = await serial(() => commitPlan(planned, context));
    return { created: result.status === 'completed', path: planned.items[0].target, id: result.id };
  }

  return { invoke, executeAuthorized, dispose() { disposed = true; plans.clear(); } };
}

module.exports = { createFilespace };
