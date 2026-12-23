const os = require('node:os');
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const { randomUUID } = require('node:crypto');
const { SOURCE_NAMES, readCatalog, launcherCandidates, firstFile } = require('./windows/games.cjs');
const { useFiles, isWithin } = require('./windows/files.cjs');
const { createTemporaryFiles } = require('./windows/temporary.cjs');
const { createShortcuts } = require('./windows/shortcuts.cjs');
const { createWindowActions } = require('./windows/window-actions.cjs');
const { createProgramTools } = require('./windows/program-tools.cjs');

const exec = promisify(execFile);
const WINDOWS = process.platform === 'win32';
const SERVICES = {
  whatsapp: ['WhatsApp', 'https://web.whatsapp.com/'],
  instagram: ['Instagram', 'https://www.instagram.com/'],
  tiktok: ['TikTok', 'https://www.tiktok.com/'],
  telegram: ['Telegram', 'https://web.telegram.org/'],
  discord: ['Discord', 'https://discord.com/app'],
  spotify: ['Spotify', 'https://open.spotify.com/'],
  youtube: ['YouTube', 'https://www.youtube.com/'],
  gmail: ['Gmail', 'https://mail.google.com/'],
  outlook: ['Outlook', 'https://outlook.live.com/mail/'],
  github: ['GitHub', 'https://github.com/'],
};
const WINDOWS_APPS = {
  explorer: ['Explorador de Arquivos', 'explorer.exe'],
  notepad: ['Bloco de Notas', 'System32/notepad.exe'],
  calculator: ['Calculadora', 'System32/calc.exe'],
  taskmanager: ['Gerenciador de Tarefas', 'System32/Taskmgr.exe'],
  settings: ['Configurações do Windows', 'ms-settings:'],
  terminal: ['Terminal do Windows', 'System32/cmd.exe'],
  paint: ['Paint', 'System32/mspaint.exe'],
  eventviewer: ['Visualizador de Eventos', 'System32/eventvwr.exe'],
  taskbar: ['Configurações da barra de tarefas', 'ms-settings:taskbar'],
  display: ['Configurações de vídeo', 'ms-settings:display'],
  startup: ['Aplicativos de inicialização', 'ms-settings:startupapps'],
  updates: ['Windows Update', 'ms-settings:windowsupdate'],
  personalization: ['Personalização do Windows', 'ms-settings:personalization'],
};
const DEVELOPER_APPS = {
  vscode: ['Visual Studio Code', ['Microsoft VS Code/Code.exe']],
  visualstudio: ['Visual Studio', []],
  blender: ['Blender', ['Blender Foundation/Blender 4.5/blender.exe', 'Blender Foundation/Blender 4.2/blender.exe']],
  roblox: ['Roblox Studio', []],
  unity: ['Unity Hub', ['Unity Hub/Unity Hub.exe']],
  godot: ['Godot', []],
  unreal: ['Epic Games Launcher', ['Epic Games/Launcher/Portal/Binaries/Win64/EpicGamesLauncher.exe']],
  rainmeter: ['Rainmeter', ['Rainmeter/Rainmeter.exe']],
};
const STANDARD_PROFILES = {
  balanced: '381b4222-f694-41f0-9685-ff5bb260df2e',
  performance: '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c',
  saver: 'a1841308-3541-4fab-bc81-f71556f20b4a',
};
const GUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/iu;
const AUDIO_KEYS = new Set(['up', 'down', 'mute']);
const ARRANGEMENT_MODES = new Set(['vertical', 'horizontal', 'cascade', 'showDesktop']);
const FILE_ACTIONS = new Set(['files:search', 'files:mkdir', 'files:write', 'files:rename']);
const NO_EXPIRY = Number.MAX_SAFE_INTEGER;

function requireWindows() {
  if (!WINDOWS) throw new Error('Essa função usa uma API disponível no Windows.');
}

function systemExecutable(name) {
  return path.join(process.env.SystemRoot || 'C:\\Windows', name);
}

function fraction(used, total) {
  return Number.isFinite(total) && Number.isFinite(used) && total > 0
    ? Math.min(100, Math.max(0, Math.round(used / total * 100))) : null;
}

function optionalNumber(value) {
  if (value === null || value === undefined || !String(value).trim()) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function captureCpu() {
  return os.cpus().reduce((sample, processor) => {
    sample.idle += processor.times.idle;
    sample.total += Object.values(processor.times).reduce((total, time) => total + time, 0);
    return sample;
  }, { idle: 0, total: 0 });
}

async function cpuUsage() {
  const before = captureCpu();
  await delay(180);
  const after = captureCpu();
  const elapsed = after.total - before.total;
  return fraction(elapsed - (after.idle - before.idle), elapsed);
}

function cached(loader, lifetime) {
  let entry;
  return function cachedValue(force = false) {
    if (force || !entry || Date.now() > entry.expires) {
      const current = { value: Promise.resolve().then(loader), expires: NO_EXPIRY };
      entry = current;
      current.value.then(
        () => { current.expires = Date.now() + lifetime; },
        () => { if (entry === current) entry = undefined; },
      );
    }
    return entry.value;
  };
}

function normalizeWindowsDisks(result) {
  return (result.disks || []).map(device => ({
    name: [device.DeviceID, device.VolumeName].filter(Boolean).join(' · '),
    total: optionalNumber(device.Size),
    free: optionalNumber(device.FreeSpace),
    usage: fraction(device.Size - device.FreeSpace, device.Size),
  }));
}

async function readLocalDisks(location) {
  const stat = await fs.statfs(location);
  const total = stat.blocks * stat.bsize;
  const free = stat.bavail * stat.bsize;
  return [{ name: path.parse(location).root || location, total, free, usage: fraction(total - free, total) }];
}

function parseNvidia(result) {
  return result.trim().split(/\r?\n/u).filter(Boolean).map(line => {
    const cells = line.split(',').map(item => item.trim());
    const [name, usage, memoryUsed, memoryTotal, temperature, power, driver] = cells;
    return {
      name,
      usage: optionalNumber(usage),
      memoryUsed: optionalNumber(memoryUsed) === null ? null : Number(memoryUsed) * 1024 * 1024,
      memoryTotal: optionalNumber(memoryTotal) === null ? null : Number(memoryTotal) * 1024 * 1024,
      temperature: optionalNumber(temperature),
      power: optionalNumber(power),
      driver: driver || null,
    };
  });
}

async function nvidiaTelemetry() {
  const executable = WINDOWS
    ? await firstFile([
      systemExecutable('System32/nvidia-smi.exe'),
      process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'NVIDIA Corporation', 'NVSMI', 'nvidia-smi.exe'),
    ])
    : 'nvidia-smi';
  if (!executable) return [];
  try {
    const result = await exec(executable, [
      '--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,driver_version',
      '--format=csv,noheader,nounits',
    ], { windowsHide: true, timeout: 2500, maxBuffer: 128 * 1024, encoding: 'utf8' });
    return parseNvidia(result.stdout);
  } catch {
    return [];
  }
}

function combineAdapters(gpus, adapters) {
  return [...gpus, ...adapters.filter(adapter =>
    !gpus.some(gpu => gpu.name.toLowerCase().includes(adapter.Name?.replace(/^NVIDIA\s+/iu, '').toLowerCase())),
  ).map(adapter => ({
    name: adapter.Name,
    usage: null,
    memoryUsed: null,
    // The legacy WMI AdapterRAM field cannot represent current discrete GPU capacities.
    memoryTotal: null,
    temperature: null,
    power: null,
    driver: adapter.DriverVersion || null,
  }))];
}

function parsePower(output) {
  const schemes = [];
  for (const line of output.split(/\r?\n/u)) {
    const id = line.match(GUID)?.[0]?.toLowerCase();
    if (!id) continue;
    const name = line.match(/\((.*)\)/u)?.[1]?.trim() || id;
    schemes.push({ id, name, active: /\*\s*$/u.test(line) });
  }
  return schemes;
}

function cleanUserName(value, fallback) {
  const name = typeof value === 'string' ? value.trim().replace(/[\x00-\x1f\x7f]/gu, '') : '';
  return name.slice(0, 120) || fallback;
}

function diagnosticsRecommendations(sample) {
  const notes = [];
  if (sample.cpu.usage >= 90) notes.push('A CPU passou de 90% nesta leitura. Confira os processos e repita a medição durante o problema.');
  if (sample.memory.usage >= 85) notes.push('A RAM passou de 85% nesta leitura. Revise os aplicativos com maior consumo de memória.');
  for (const disk of sample.disks.filter(item => item.usage >= 90)) {
    notes.push('O volume ' + disk.name + ' está acima de 90% de ocupação.');
  }
  for (const gpu of sample.gpu) {
    if (gpu.temperature >= 85) notes.push(gpu.name + ' atingiu ' + gpu.temperature + ' °C. Confira ventilação e o limite indicado pelo fabricante.');
    if (/GTX 1660 SUPER/iu.test(gpu.name)) {
      notes.push('GTX 1660 Super detectada. Para testar jogos em 1080p, comece com o perfil Médio e acompanhe a VRAM antes de elevar texturas e sombras.');
    }
  }
  if (!notes.length) notes.push('As métricas desta leitura ficaram abaixo dos limites de atenção usados pelo assistente.');
  return notes;
}

async function linuxProcesses() {
  try {
    const { stdout } = await exec('ps', ['-eo', 'pid,comm,%cpu,rss', '--sort=-rss'], { timeout: 2000, maxBuffer: 1024 * 1024 });
    return stdout.trim().split(/\r?\n/u).slice(1, 31).map(line => {
      const [, pid, name, percent, memory] = /^\s*(\d+)\s+(.+?)\s+([\d.]+)\s+(\d+)\s*$/u.exec(line) || [];
      return pid ? { pid: Number(pid), name, cpuPercent: Number(percent), memory: Number(memory) * 1024 } : null;
    }).filter(Boolean);
  } catch {
    return [];
  }
}

function byInstallDirectory(game, processPath) {
  return game.launcher !== 'manual' && game.installDirectory &&
    path.isAbsolute(processPath) && isWithin(game.installDirectory, processPath);
}

function isRunning(game, active) {
  return (game.launcher === 'steam' && active.steamNames.has(game.nativeId)) ||
    active.processes.some(executable =>
      (game.executable && game.executable.toLowerCase() === executable.toLowerCase()) || byInstallDirectory(game, executable),
    );
}

const NON_GAME_PROCESSES = new Set([
  'applicationframehost.exe', 'battle.net.exe', 'battle.net launcher.exe', 'eadesktop.exe',
  'epicgameslauncher.exe', 'explorer.exe', 'galaxyclient.exe', 'gamingservices.exe',
  'gamebar.exe', 'searchhost.exe', 'shellexperiencehost.exe', 'startmenuexperiencehost.exe',
  'steam.exe', 'steamwebhelper.exe', 'ubisoftconnect.exe', 'upc.exe', 'xboxpcapp.exe',
]);

function localWindowsPath(candidate) {
  if (typeof candidate !== 'string' || !/^[a-z]:[\\/]/iu.test(candidate) ||
      /[<>:"|?*\x00-\x1f]/u.test(candidate.slice(2))) return null;
  return path.win32.normalize(candidate).toLowerCase();
}

function recognizeForegroundGame(games, foreground, ownerPid = process.pid) {
  if (!Number.isInteger(foreground?.pid) || foreground.pid <= 0 || foreground.pid === ownerPid) return null;
  const executable = localWindowsPath(foreground.executable);
  if (!executable || path.win32.extname(executable) !== '.exe' ||
      NON_GAME_PROCESSES.has(path.win32.basename(executable))) return null;

  const eligible = games.filter(game => typeof game?.name === 'string' && game.name.trim());
  const exact = eligible.find(game => localWindowsPath(game.executable) === executable);
  if (exact) return exact.name;

  // Install metadata is the fallback for stores whose manifests omit the game executable.
  let nearest = null;
  let ambiguous = false;
  for (const game of eligible) {
    if (game.launcher === 'manual' || localWindowsPath(game.executable)) continue;
    const directory = localWindowsPath(game.installDirectory);
    if (!directory || directory === path.win32.parse(directory).root) continue;
    const prefix = directory.endsWith('\\') ? directory : directory + '\\';
    if (!executable.startsWith(prefix)) continue;
    if (!nearest || prefix.length > nearest.depth) {
      nearest = { name: game.name, depth: prefix.length };
      ambiguous = false;
    } else if (prefix.length === nearest.depth && nearest.name !== game.name) {
      ambiguous = true;
    }
  }
  return ambiguous ? null : nearest?.name ?? null;
}

function normalizeProcesses(value) {
  return {
    steamNames: new Set((value.steam || []).map(String)),
    processes: (value.processes || []).filter(item => typeof item === 'string'),
  };
}

function launchExecutable(executable, parameters = [], cwd = path.dirname(executable)) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, parameters, { cwd, detached: true, stdio: 'ignore', windowsHide: false, shell: false });
    child.once('spawn', () => { child.unref(); resolve(); });
    child.once('error', reject);
  });
}

function createSystem({ shell, dataDir }) {
  const dbPath = path.join(dataDir, 'windows-system.json');
  const userTemp = WINDOWS && process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Temp');
  const temporary = createTemporaryFiles({ tempDirectory: userTemp, dataDir });
  const shortcuts = createShortcuts({ supported: WINDOWS, native: readNative, launch: launchExecutable });
  const windowActions = createWindowActions({ supported: WINDOWS, native: readNative });
  const programTools = createProgramTools({ supported: WINDOWS, shell, native: readNative,
    listWindows: windowActions.list, resolveWindow: windowActions.resolve, launchExplorer: () => openApp('explorer') });
  const scripts = new Map();
  let mutation = Promise.resolve();
  const playStarts = new Map();
  const samples = [];
  let statePromise;

  function readState() {
    if (!statePromise) {
      statePromise = fs.readFile(dbPath, 'utf8').then(JSON.parse).then(value => ({
        manual: Array.isArray(value.manual) ? value.manual : [],
        favorites: Array.isArray(value.favorites) ? value.favorites : [],
        play: value.play || {},
        previousPowerId: value.previousPowerId || null,
        previousWallpaper: value.previousWallpaper ?? null,
      })).catch((error) => {
        if (error.code !== 'ENOENT') throw new Error('Não foi possível abrir as configurações locais do sistema.', { cause: error });
        return { manual: [], favorites: [], play: {}, previousPowerId: null, previousWallpaper: null };
      });
    }
    return statePromise;
  }

  function withMutation(fn) {
    const pending = mutation.then(fn);
    mutation = pending.catch(() => {});
    return pending;
  }

  async function persistState(value) {
    await fs.mkdir(dataDir, { recursive: true });
    const pendingPath = dbPath + '.' + randomUUID() + '.tmp';
    try {
      await fs.writeFile(pendingPath, JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 });
      await fs.rename(pendingPath, dbPath);
    } finally {
      await fs.rm(pendingPath, { force: true }).catch(() => {});
    }
    statePromise = Promise.resolve(value);
  }

  function updateState(fn) {
    return withMutation(async () => {
      const value = structuredClone(await readState());
      const outcome = await fn(value);
      await persistState(value);
      return outcome;
    });
  }

  async function readNative(action, payload = {}) {
    requireWindows();
    const specialScripts = {
      foreground: 'foreground.ps1',
      'shortcuts-catalog': 'shortcuts.ps1',
      'shortcuts-verify': 'shortcuts.ps1',
      'windows-catalog': 'window-actions.ps1',
      'windows-control': 'window-actions.ps1',
      'programs-close': 'program-tools.ps1',
      'programs-inspect': 'program-tools.ps1',
    };
    const filename = specialScripts[action] || 'native.ps1';
    if (!scripts.has(filename)) {
      scripts.set(filename, fs.readFile(path.join(__dirname, 'windows', filename), 'utf8')
        .then(source => Buffer.from(source, 'utf16le').toString('base64')));
    }
    const script = await scripts.get(filename);
    try {
      const { stdout } = await exec(systemExecutable('System32/WindowsPowerShell/v1.0/powershell.exe'), [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', script,
      ], {
        windowsHide: true, timeout: action === 'foreground' ? 2500 : action === 'programs-inspect' ? 5000 : 15_000, maxBuffer: 3 * 1024 * 1024, encoding: 'utf8',
        env: { ...process.env, ASTRAS_NATIVE_ACTION: action, ASTRAS_NATIVE_DATA: JSON.stringify(payload) },
      });
      return JSON.parse(stdout.replace(/^\uFEFF/u, ''));
    } catch (error) {
      const description = error.killed ? 'A consulta nativa excedeu o tempo limite.' : 'O Windows não conseguiu executar essa operação.';
      throw new Error(description, { cause: error });
    }
  }

  async function power(args) {
    requireWindows();
    try {
      const { stdout } = await exec(systemExecutable('System32/powercfg.exe'), args,
        { windowsHide: true, timeout: 6000, maxBuffer: 64 * 1024 });
      return stdout;
    } catch (error) {
      throw new Error('O Windows recusou a consulta ou alteração do plano de energia.', { cause: error });
    }
  }

  const foregroundWindow = cached(() => WINDOWS ? readNative('foreground').catch(() => null) : null, 2000);

  async function activeWindowBounds() {
    const bounds = await foregroundWindow();
    if (!bounds) return null;
    const { x, y, width, height, pid } = bounds;
    return { x, y, width, height, pid };
  }
  const hardware = cached(() => WINDOWS ? readNative('desktop') : {}, 30_000);
  const current = cached(() => WINDOWS ? readNative('game-processes').then(normalizeProcesses) : normalizeProcesses({}), 4500);
  const catalog = cached(() => WINDOWS ? readNative('game-catalog').then(result => readCatalog(result)) : {
    games: [],
    sources: Object.entries(SOURCE_NAMES).map(([id, name]) => ({ id, name, status: id === 'manual' ? 'ready' : 'unsupported' })),
    launchers: {},
  }, 45_000);

  const telemetry = cached(async () => {
    const [cpu, gpu, inventory] = await Promise.all([cpuUsage(), nvidiaTelemetry(), hardware().catch(() => ({}))]);
    const total = os.totalmem();
    const used = total - os.freemem();
    const disks = WINDOWS ? normalizeWindowsDisks(inventory) : await readLocalDisks(dataDir).catch(() => []);
    const result = {
      platform: process.platform,
      hostname: os.hostname(),
      uptime: os.uptime(),
      cpu: { name: os.cpus()[0]?.model?.trim() || os.arch(), threads: os.cpus().length, usage: cpu },
      memory: { total, used, usage: fraction(used, total) },
      disks,
      gpu: combineAdapters(gpu, inventory.adapters || []),
      battery: inventory.battery ? {
        charge: optionalNumber(inventory.battery.EstimatedChargeRemaining),
        status: optionalNumber(inventory.battery.BatteryStatus),
      } : null,
    };
    samples.push({ time: new Date().toISOString(), cpu: cpu, memory: result.memory.usage, gpu: gpu[0]?.usage ?? null, temperature: gpu[0]?.temperature ?? null });
    if (samples.length > 120) samples.shift();
    return result;
  }, 2200);

  async function games(force) {
    const [stored, indexed, active] = await Promise.all([readState(), catalog(force), current()]);
    return { stored, indexed, active, all: [...indexed.games, ...stored.manual] };
  }

  async function trackRunning(all, active) {
    const running = all.filter(game => isRunning(game, active));
    const ids = new Set(running.map(game => game.id));
    const now = Date.now();
    for (const game of running) {
      if (!playStarts.has(game.id)) playStarts.set(game.id, now);
    }
    const completed = [...playStarts.entries()].filter(([id]) => !ids.has(id));
    for (const [id] of completed) playStarts.delete(id);
    if (completed.length) {
      try {
        await updateState(value => {
          for (const [id, started] of completed) {
            value.play[id] = {
              played: (value.play[id]?.played || 0) + Math.max(0, Math.floor((now - started) / 1000)),
              lastPlayed: new Date(now).toISOString(),
            };
          }
        });
      } catch (error) {
        for (const [id, started] of completed) if (!playStarts.has(id)) playStarts.set(id, started);
        throw error;
      }
    }
    return running[0]?.name || null;
  }

  async function runningGame() {
    if (!WINDOWS) return null;
    const { all, active } = await games(false);
    return trackRunning(all, active);
  }

  async function foregroundGame() {
    if (!WINDOWS) return null;
    try {
      const [stored, indexed] = await Promise.all([readState(), catalog(false)]);
      return recognizeForegroundGame([...indexed.games, ...stored.manual], await foregroundWindow());
    } catch {
      return null;
    }
  }

  async function appsList() {
    const apps = Object.entries(SERVICES).map(([id, [name, uri]]) => ({ id, name, uri, category: 'serviço' }));
    if (!WINDOWS) return { apps };
    apps.push(...Object.entries(WINDOWS_APPS).map(([id, [name]]) => ({ id, name, category: 'Windows' })));
    const desktopPaths = await installedApps();
    apps.push(...Object.entries(desktopPaths).filter(([, executable]) => executable)
      .map(([id]) => ({ id, name: DEVELOPER_APPS[id]?.[0] || SOURCE_NAMES[id], category: DEVELOPER_APPS[id] ? 'ferramenta' : 'launcher' })));
    return { apps };
  }

  const installedApps = cached(async () => {
    const appPaths = { ...launcherCandidates(), ...(await catalog(false).catch(() => ({ launchers: {} }))).launchers };
    const programDirectories = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')].filter(Boolean);
    for (const [id, [, locations]] of Object.entries(DEVELOPER_APPS)) {
      appPaths[id] = await firstFile(programDirectories.flatMap(directory => locations.map(location => path.join(directory, location))));
    }
    for (const [id, entry] of Object.entries(appPaths)) {
      if (Array.isArray(entry)) appPaths[id] = await firstFile(entry);
    }
    return appPaths;
  }, 45_000);

  async function openApp(id) {
    if (typeof id !== 'string') throw new Error('Selecione um aplicativo.');
    if (Object.hasOwn(SERVICES, id)) {
      await shell.openExternal(SERVICES[id][1]);
      return { ok: true };
    }
    requireWindows();
    if (Object.hasOwn(WINDOWS_APPS, id)) {
      const filename = WINDOWS_APPS[id][1];
      if (filename.endsWith(':') || filename.startsWith('ms-settings:')) await shell.openExternal(filename);
      else await launchExecutable(systemExecutable(filename));
      return { ok: true };
    }
    const installed = await installedApps();
    const filename = Object.hasOwn(installed, id) ? installed[id] : null;
    if (!filename) throw new Error('Aplicativo não localizado nas instalações reconhecidas.');
    if (filename === 'ms-xbox:') await shell.openExternal(filename);
    else await launchExecutable(filename);
    return { ok: true };
  }

  function powerChange(id, restore = false) {
    return withMutation(async () => {
      const record = structuredClone(await readState());
      const selected = restore ? record.previousPowerId : (Object.hasOwn(STANDARD_PROFILES, id || '') ? STANDARD_PROFILES[id] : id);
      if (typeof selected !== 'string' || selected.match(GUID)?.[0] !== selected) {
        throw new Error(restore ? 'Nenhum plano anterior foi registrado.' : 'Escolha um plano de energia válido.');
      }
      const schemes = parsePower(await power(['/list']));
      if (!schemes.some(scheme => scheme.id === selected.toLowerCase())) {
        throw new Error('Esse plano de energia não está instalado no Windows.');
      }
      const active = schemes.find(scheme => scheme.active)?.id;
      if (!active) throw new Error('Não foi possível guardar o plano de energia atual.');
      if (active === selected.toLowerCase()) return { id: active, previous: record.previousPowerId };
      record.previousPowerId = active;
      await persistState(record);
      await power(['/setactive', selected]);
      const updated = parsePower(await power(['/list'])).find(scheme => scheme.active)?.id;
      if (updated !== selected.toLowerCase()) throw new Error('O plano definido não apareceu como ativo na verificação do Windows.');
      return { id: updated, previous: record.previousPowerId };
    });
  }

  function changeWallpaper(filename, restore = false) {
    return withMutation(async () => {
      const record = structuredClone(await readState());
      const selected = restore ? record.previousWallpaper : filename;
      if (selected === null) throw new Error('Nenhum papel de parede anterior foi registrado.');
      const previous = await readNative('wallpaper-read');
      if (previous.path === selected) return { ok: true };
      record.previousWallpaper = previous.path;
      await persistState(record);
      return readNative('wallpaper-set', { path: selected });
    });
  }

  async function invoke(action, payload = {}) {
    if (FILE_ACTIONS.has(action)) return useFiles(action, payload);
    if (action.startsWith('temp:')) return temporary.invoke(action, payload);
    if (action.startsWith('programs:')) return programTools.invoke(action, payload);
    switch (action) {
      case 'capabilities':
        return { platform: process.platform, nativeWindows: WINDOWS, appShortcuts: Object.keys(SERVICES),
          features: { telemetry: true, games: WINDOWS, diagnostics: true, network: true, files: true, temporary: Boolean(userTemp), shortcuts: WINDOWS, windows: WINDOWS, desktop: WINDOWS, power: WINDOWS, audio: WINDOWS } };
      case 'telemetry':
        return telemetry();
      case 'performance:history':
        return { samples: samples.slice() };
      case 'apps:list':
        return appsList();
      case 'apps:open':
        return openApp(payload.id);
      case 'games:list': {
        const record = await games(payload.refresh === true);
        const running = await trackRunning(record.all, record.active);
        const stored = await readState();
        const displayed = record.all.map(game => {
          const play = stored.play[game.id];
          const extra = playStarts.has(game.id) ? Math.floor((Date.now() - playStarts.get(game.id)) / 1000) : 0;
          return {
            id: game.id, name: game.name, launcher: game.launcher, executable: game.executable || null,
            image: game.image ? game.id : null, uri: game.uri || null, running: isRunning(game, record.active),
            favorite: stored.favorites.includes(game.id), playTimeSeconds: (play?.played || 0) + extra,
            lastPlayed: play?.lastPlayed || null,
          };
        });
        return { games: displayed, sources: record.indexed.sources, running };
      }
      case 'games:cover': {
        const record = await games(false);
        const game = record.all.find(item => item.id === payload.id);
        if (!game?.image || !/\.(jpe?g|png)$/iu.test(game.image)) return null;
        const stat = await fs.stat(game.image);
        if (stat.size > 1024 * 1024) return null;
        const image = await fs.readFile(game.image);
        const png = /\.png$/iu.test(game.image);
        const header = png ? image.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' : image.subarray(0, 2).toString('hex') === 'ffd8';
        return header ? 'data:image/' + (png ? 'png' : 'jpeg') + ';base64,' + image.toString('base64') : null;
      }
      case 'games:add': {
        requireWindows();
        if (typeof payload.executable !== 'string' || !path.isAbsolute(payload.executable) || !/\.exe$/iu.test(payload.executable)) {
          throw new Error('Selecione um executável do Windows (.exe).');
        }
        const executable = await fs.realpath(payload.executable);
        if (!/^[A-Z]:[\\/]/iu.test(executable) || !/\.exe$/iu.test(executable) || !(await fs.stat(executable)).isFile()) {
          throw new Error('Escolha um executável em uma unidade local.');
        }
        const name = cleanUserName(payload.name, path.basename(executable, path.extname(executable)));
        return updateState(record => {
          const duplicate = record.manual.find(item => item.executable.toLowerCase() === executable.toLowerCase());
          if (duplicate) return { id: duplicate.id, name: duplicate.name };
          const id = 'manual:' + randomUUID();
          record.manual.push({ id, name, launcher: 'manual', executable });
          return { id, name };
        });
      }
      case 'games:remove':
        return updateState(record => {
          if (typeof payload.id !== 'string' || !record.manual.some(game => game.id === payload.id)) {
            throw new Error('Escolha um jogo adicionado manualmente.');
          }
          record.manual = record.manual.filter(game => game.id !== payload.id);
          record.favorites = record.favorites.filter(id => id !== payload.id);
          delete record.play[payload.id];
          return { ok: true };
        });
      case 'games:favorite': {
        const record = await games(false);
        if (!record.all.some(game => game.id === payload.id)) throw new Error('Jogo não encontrado.');
        return updateState(value => {
          const favorite = typeof payload.value === 'boolean' ? payload.value : !value.favorites.includes(payload.id);
          value.favorites = value.favorites.filter(id => id !== payload.id);
          if (favorite) value.favorites.push(payload.id);
          return { favorite };
        });
      }
      case 'games:launch': {
        requireWindows();
        const record = await games(false);
        const game = record.all.find(item => item.id === payload.id);
        if (!game) throw new Error('Jogo não encontrado.');
        if (game.uri) await shell.openExternal(game.uri);
        else if (game.appUserModelId) await launchExecutable(systemExecutable('explorer.exe'), ['shell:AppsFolder\\' + game.appUserModelId]);
        else if (game.executable) await launchExecutable(game.executable);
        else throw new Error('O launcher não informou um comando de inicialização disponível.');
        await updateState(value => {
          value.play[game.id] = { played: value.play[game.id]?.played || 0, lastPlayed: new Date().toISOString() };
        });
        return { id: game.id, name: game.name };
      }
      case 'power:list': {
        const [output, stored] = await Promise.all([power(['/list']), readState()]);
        return { schemes: parsePower(output), previous: stored.previousPowerId };
      }
      case 'power:set':
        return powerChange(payload.id);
      case 'power:restore':
        return powerChange(null, true);
      case 'audio:get':
        return readNative('audio', { operation: 'get' });
      case 'audio:set': {
        if (!Number.isInteger(payload.value) || payload.value < 0 || payload.value > 100) {
          throw new Error('Informe um volume inteiro entre 0 e 100.');
        }
        return readNative('audio', { operation: 'set', value: payload.value });
      }
      case 'audio:key': {
        if (!AUDIO_KEYS.has(payload.key)) throw new Error('Comando de áudio inválido.');
        return readNative('audio', { operation: payload.key });
      }
      case 'shortcuts:list':
        return shortcuts.list(payload);
      case 'shortcuts:open':
        return shortcuts.open(payload.id);
      case 'windows:list':
        return windowActions.list();
      case 'windows:control':
        return windowActions.control(payload);
      case 'windows:arrange': {
        if (!ARRANGEMENT_MODES.has(payload.mode)) throw new Error('Organização de janelas inválida.');
        return readNative('arrange', { mode: payload.mode });
      }
      case 'workstation:lock':
        return readNative('lock');
      case 'desktop:icons': {
        if (typeof payload.visible !== 'boolean') throw new Error('Escolha se os ícones serão exibidos.');
        return readNative('desktop-icons', { visible: payload.visible });
      }
      case 'desktop:wallpaper': {
        requireWindows();
        if (typeof payload.path !== 'string' || !path.isAbsolute(payload.path) ||
            !/\.(?:jpe?g|png|bmp)$/iu.test(payload.path) || !(await fs.stat(payload.path)).isFile()) {
          throw new Error('Escolha uma imagem JPG, PNG ou BMP.');
        }
        return changeWallpaper(payload.path);
      }
      case 'desktop:wallpaperRestore':
        return changeWallpaper(null, true);
      case 'diagnostics': {
        const [sample, readings] = await Promise.all([telemetry(), WINDOWS ? readNative('diagnostics') : Promise.resolve(null)]);
        const processes = readings ? (readings.processes || []).map(item => ({
          pid: item.Id, name: item.Name, cpuSeconds: optionalNumber(item.CPU), memory: item.WorkingSet64,
        })) : await linuxProcesses();
        const events = readings?.events || [];
        const startups = (readings?.startups || []).map(item => ({ name: item.Name, command: item.Command, location: item.Location }));
        return { events, startups, processes, recommendations: diagnosticsRecommendations(sample) };
      }
      case 'diagnostics:network': {
        if (WINDOWS) return readNative('network');
        const interfaces = Object.entries(os.networkInterfaces()).map(([name, entries]) => ({
          name, ipv4: entries.filter(entry => entry.family === 'IPv4').map(entry => entry.address),
          ipv6: entries.filter(entry => entry.family === 'IPv6').map(entry => entry.address),
        }));
        return { interfaces };
      }
      default:
        throw new Error('Operação de sistema desconhecida.');
    }
  }

  return {
    invoke, runningGame, foregroundGame, activeWindowBounds,
    describeShortcut: shortcuts.describe, describeProgram: programTools.describe,
    captureWindowIdentity: windowActions.captureWindowIdentity,
  };
}

module.exports = { createSystem, parsePower, parseNvidia, recognizeForegroundGame };
