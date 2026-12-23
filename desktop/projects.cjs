const { spawn } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const maxFile = 512 * 1024;
const ignoredDirs = new Set(['node_modules', 'dist', 'build', 'coverage', 'vendor', 'target', '__pycache__']);
const allowedDotfiles = new Set(['.gitignore', '.gitattributes', '.editorconfig', '.prettierrc', '.eslintrc']);
const commands = {
  'git-status': ['git', 'status', '--short'],
  'git-diff': ['git', 'diff', '--no-ext-diff', '--no-textconv', '--stat'],
  'npm-test': ['npm', 'test'],
  'npm-build': ['npm', 'run', 'build'],
  'npm-install': ['npm', 'install', '--ignore-scripts', '--no-audit', '--no-fund'],
  'python-test': ['python', '-m', 'unittest', 'discover'],
};

function visible(name) {
  return (!name.startsWith('.') || allowedDotfiles.has(name))
    && !ignoredDirs.has(name)
    && !/^(credentials|secrets?)(\.|$)|\.p(?:em|fx|12)$|\.key$/i.test(name);
}

function assertIn(root, target) {
  const relative = path.relative(root, target);
  if (relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) {
    throw new Error('O caminho está fora do projeto.');
  }
}

async function resolveFile(root, name) {
  if (typeof name !== 'string' || !name.length || name.length > 400) throw new Error('Caminho inválido.');
  const segments = name.split(/[\\/]/);
  if (segments.some(part => !part.length || !visible(part) || /[:?*<>|\x00-\x1f]/.test(part)
    || /[ .]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw new Error('Escolha um caminho de arquivo regular dentro do projeto.');
  }
  const candidate = path.resolve(root, ...segments);
  assertIn(root, candidate);
  const parent = await fs.realpath(path.dirname(candidate));
  assertIn(root, parent);
  const file = path.join(parent, path.basename(candidate));
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new Error('O caminho não é um arquivo regular.');
    if (stat.size > maxFile) throw new Error('O arquivo ultrapassa o limite de 512 KiB.');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  return file;
}

async function projectFiles(root) {
  const files = [];
  const queue = [''];
  for (let visited = 0; queue.length && visited < 200 && files.length < 700; visited++) {
    const dir = queue.shift();
    const entries = await fs.readdir(path.join(root, dir), { withFileTypes: true });
    for (const entry of entries) {
      if (!visible(entry.name)) continue;
      const relative = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) queue.push(relative);
      else if (entry.isFile()) files.push(relative);
      if (files.length >= 700) break;
    }
  }
  return files.sort((a, b) => a.localeCompare(b));
}

async function atomicWrite(filename, contents) {
  const temp = path.join(path.dirname(filename), '.astras-' + randomUUID());
  try {
    await fs.writeFile(temp, contents, { mode: 0o600, flag: 'wx' });
    await fs.rename(temp, filename);
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {});
  }
}

function capture(command, args, { cwd, signal, timeout = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error('Execução interrompida.')); return; }
    const detached = process.platform !== 'win32';
    const child = spawn(command, args, {
      cwd, detached, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', NODE_OPTIONS: '' },
    });
    let stdout = '';
    let stderr = '';
    let reason = '';
    function stop(message) {
      if (reason) return;
      reason = message;
      if (!child.pid) return;
      if (process.platform === 'win32') {
        const kill = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        kill.on('error', () => child.kill());
      } else {
        try { process.kill(-child.pid, 'SIGKILL'); }
        catch { child.kill(); }
      }
    }
    const abort = () => stop('Execução interrompida.');
    const timer = setTimeout(() => stop('O comando excedeu o tempo disponível.'), timeout);
    signal?.addEventListener('abort', abort, { once: true });
    child.stdout.setEncoding('utf8').on('data', text => { stdout = (stdout + text).slice(-100_000); });
    child.stderr.setEncoding('utf8').on('data', text => { stderr = (stderr + text).slice(-100_000); });
    child.on('error', err => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      reject(new Error(err.code === 'ENOENT' ? 'Instale a ferramenta solicitada e disponibilize-a no PATH.' : err.message));
    });
    child.on('close', code => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (reason) reject(new Error(reason));
      else resolve({ exitCode: code ?? 1, stdout, stderr });
    });
  });
}

async function executableFor(command, args, signal) {
  if (process.platform !== 'win32') return [command === 'python' ? 'python3' : command, ...args];
  if (command !== 'npm' && command !== 'code') return [command, ...args];
  const { stdout } = await capture('where.exe', [command === 'npm' ? 'npm.cmd' : 'code.cmd'], { signal, timeout: 8000 });
  const shim = stdout.split(/\r?\n/).find(line => path.isAbsolute(line.trim()))?.trim();
  if (!shim) throw new Error('Disponibilize ' + command + ' no PATH do Windows.');
  const directory = path.dirname(shim);
  if (command === 'code') return [path.resolve(directory, '..', 'Code.exe'), ...args];
  const cli = path.join(directory, 'node_modules', 'npm', 'bin', 'npm-cli.js');
  await fs.access(cli).catch(() => { throw new Error('Instale o Node.js com a distribuição padrão do npm.'); });
  return ['node.exe', cli, ...args];
}

function createProjects({ dataDir, shell, pickGranted, confirm }) {
  const registry = path.join(dataDir, 'projects.json');
  const running = new Map();
  let sequence = Promise.resolve();
  const withWrite = operation => {
    const pending = sequence.then(operation);
    sequence = pending.catch(() => {});
    return pending;
  };
  async function load() {
    try { return JSON.parse(await fs.readFile(registry, 'utf8')); }
    catch (err) { if (err.code === 'ENOENT') return []; throw err; }
  }
  async function invoke(action, payload = {}) {
    if (action === 'projects:list') return { projects: await load() };
    if (action === 'projects:stop') {
      running.get(payload.id)?.abort();
      return { stopped: true };
    }
    if (action === 'projects:add') {
      if (typeof payload.path !== 'string' || !pickGranted('directory', payload.path)) throw new Error('Selecione a pasta no seletor do sistema.');
      const root = await fs.realpath(payload.path);
      if (root === path.parse(root).root || !(await fs.stat(root)).isDirectory()) throw new Error('Escolha uma pasta de projeto.');
      return withWrite(async () => {
        const projects = await load();
        const existing = projects.find(project => project.path === root);
        if (existing) return existing;
        const project = { id: randomUUID(), name: path.basename(root), path: root };
        await atomicWrite(registry, JSON.stringify([...projects, project], null, 2));
        return project;
      });
    }
    const project = (await load()).find(item => item.id === payload.id);
    if (!project) throw new Error('Projeto não encontrado.');
    const root = project.path;
    if (action === 'projects:remove') {
      running.get(project.id)?.abort();
      return withWrite(async () => {
        await atomicWrite(registry, JSON.stringify((await load()).filter(item => item.id !== project.id), null, 2));
        return { removed: true };
      });
    }
    if (root !== await fs.realpath(root)) throw new Error('A pasta do projeto mudou. Selecione-a novamente.');
    if (action === 'projects:files') return { files: await projectFiles(root) };
    if (action === 'projects:read') {
      const file = await resolveFile(root, payload.path);
      const bytes = await fs.readFile(file);
      if (bytes.includes(0)) throw new Error('O editor aceita arquivos de texto.');
      return { content: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
    }
    if (action === 'projects:write' || action === 'projects:restore') {
      return withWrite(async () => {
        const file = await resolveFile(root, payload.path);
        const backupKey = createHash('sha256').update(path.relative(root, file)).digest('hex');
        const backupDir = path.join(dataDir, 'project-backups', project.id);
        const backup = path.join(backupDir, backupKey);
        let replacement = payload.content;
        if (action === 'projects:restore') replacement = await fs.readFile(backup);
        else if (typeof replacement !== 'string' || Buffer.byteLength(replacement) > maxFile) throw new Error('A edição aceita até 512 KiB.');
        if (!await confirm('Salvar alterações no projeto?', path.relative(root, file))) throw new Error('Alteração cancelada.');
        const confirmedFile = await resolveFile(root, payload.path);
        if (confirmedFile !== file) throw new Error('O caminho do arquivo mudou.');
        const previous = await fs.readFile(file).catch(err => {
          if (err.code === 'ENOENT') return null;
          throw err;
        });
        if (previous) {
          await fs.mkdir(backupDir, { recursive: true });
          await atomicWrite(backup, previous);
        }
        await atomicWrite(file, replacement);
        return { path: path.relative(root, file), backup: previous !== null };
      });
    }
    if (action === 'projects:run' || action === 'projects:open') {
      if (action === 'projects:open' && payload.editor === 'explorer') {
        const error = await shell.openPath(root);
        if (error) throw new Error(error);
        return { opened: true };
      }
      const command = action === 'projects:open' && payload.editor === 'code'
        ? ['code', '--reuse-window', root]
        : Object.hasOwn(commands, payload.command) && commands[payload.command];
      if (!command) throw new Error('Comando indisponível.');
      if (running.has(project.id)) throw new Error('Já existe atividade neste projeto.');
      const controller = new AbortController();
      running.set(project.id, controller);
      try {
        const [base, ...args] = command;
        if (!await confirm('Executar comando no projeto?', command.join(' ') + '\n' + root)) throw new Error('Execução cancelada.');
        const [binary, ...argv] = await executableFor(base, args, controller.signal);
        return await capture(binary, argv, { cwd: root, signal: controller.signal });
      } finally {
        running.delete(project.id);
      }
    }
    throw new Error('Ação de projeto indisponível.');
  }
  return { invoke, stopAll() { for (const controller of running.values()) controller.abort(); } };
}

module.exports = { createProjects };
