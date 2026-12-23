const fs = require('node:fs/promises');
const path = require('node:path');
const { isWithin } = require('./files.cjs');

const SOURCE_NAMES = {
  steam: 'Steam',
  epic: 'Epic Games',
  xbox: 'Xbox',
  ea: 'EA App',
  ubisoft: 'Ubisoft Connect',
  gog: 'GOG',
  'battle-net': 'Battle.net',
  manual: 'Manual',
};

function candidate(...parts) {
  return parts[0] ? path.join(...parts) : null;
}

function launcherCandidates(env = process.env) {
  const programFiles = env.ProgramFiles;
  const programFilesX86 = env['ProgramFiles(x86)'];
  const local = env.LOCALAPPDATA;
  return {
    steam: [candidate(programFilesX86, 'Steam', 'steam.exe'), candidate(programFiles, 'Steam', 'steam.exe')],
    epic: [candidate(programFilesX86, 'Epic Games', 'Launcher', 'Portal', 'Binaries', 'Win64', 'EpicGamesLauncher.exe'),
      candidate(programFiles, 'Epic Games', 'Launcher', 'Portal', 'Binaries', 'Win64', 'EpicGamesLauncher.exe')],
    ea: [candidate(programFiles, 'Electronic Arts', 'EA Desktop', 'EA Desktop', 'EADesktop.exe')],
    ubisoft: [candidate(programFilesX86, 'Ubisoft', 'Ubisoft Game Launcher', 'UbisoftConnect.exe'),
      candidate(programFilesX86, 'Ubisoft', 'Ubisoft Game Launcher', 'upc.exe')],
    gog: [candidate(programFilesX86, 'GOG Galaxy', 'GalaxyClient.exe'), candidate(programFiles, 'GOG Galaxy', 'GalaxyClient.exe')],
    'battle-net': [candidate(programFilesX86, 'Battle.net', 'Battle.net Launcher.exe'),
      candidate(programFilesX86, 'Battle.net', 'Battle.net.exe'), candidate(local, 'Battle.net', 'Battle.net.exe')],
  };
}

function parseVdf(source) {
  const clean = source.replace(/^\uFEFF/u, '');
  const tokens = clean.matchAll(/("(?:\\.|[^"\\])*")|([{}])|(\/\/[^\r\n]*)|([^\s]+)/gu);
  const root = Object.create(null);
  const stack = [root];
  let key = null;
  for (const token of tokens) {
    if (token[3]) continue;
    const current = stack.at(-1);
    if (token[2] === '{') {
      if (key === null || stack.length > 32) throw new Error('VDF inválido.');
      const child = Object.create(null);
      current[key] = child;
      stack.push(child);
      key = null;
    } else if (token[2] === '}') {
      if (key !== null || stack.length === 1) throw new Error('VDF inválido.');
      stack.pop();
    } else {
      const value = token[1] ? token[1].slice(1, -1).replace(/\\(["\\])/gu, '$1') : token[4];
      if (key === null) key = value.toLowerCase();
      else {
        current[key] = value;
        key = null;
      }
    }
  }
  if (key !== null || stack.length !== 1) throw new Error('VDF incompleto.');
  return root;
}

async function readLimited(target, bytes = 1024 * 1024) {
  const stat = await fs.stat(target);
  if (!stat.isFile() || stat.size > bytes) throw new Error('Manifesto inválido.');
  return fs.readFile(target, 'utf8');
}

async function existingFile(target) {
  return Boolean(target && await fs.stat(target).then(stat => stat.isFile(), () => false));
}

async function firstFile(candidates) {
  for (const item of candidates) {
    if (await existingFile(item)) return item;
  }
  return null;
}

async function entries(directory, expression, limit = 3000) {
  if (!directory) return [];
  const children = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
  return children.filter(entry => expression.test(entry.name)).slice(0, limit);
}

function localPath(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!path.isAbsolute(trimmed) || !/^[A-Z]:[\\/]/iu.test(trimmed)) return null;
  return path.normalize(trimmed);
}

function joinUnder(directory, leaf) {
  if (!directory || typeof leaf !== 'string' || !leaf) return null;
  const target = path.resolve(directory, leaf);
  return isWithin(directory, target) ? target : null;
}

function executableFromIcon(value) {
  if (typeof value !== 'string') return null;
  const match = /^\s*(?:"([^"]+\.exe)"|(.+?\.exe))(?:,\s*-?\d+)?\s*$/iu.exec(value);
  return match ? localPath(match[1] || match[2]) : null;
}

function list(value) {
  return Array.isArray(value) ? value : value ? [value] : [];
}

async function findSteam(data, knownInstall) {
  const root = localPath(data.steam) || (knownInstall && path.dirname(knownInstall));
  if (!root) return [];
  const file = path.join(root, 'steamapps', 'libraryfolders.vdf');
  const parsed = await readLimited(file).then(parseVdf).catch(() => ({}));
  const paths = Object.values(parsed.libraryfolders || {})
    .map(value => localPath(typeof value === 'object' && value ? value.path : value))
    .filter(Boolean);
  const libraries = [...new Set([root, ...paths])];
  const games = [];
  for (const library of libraries) {
    const directory = path.join(library, 'steamapps');
    const manifests = await entries(directory, /^appmanifest_\d+\.acf$/u);
    for (const entry of manifests) {
      if (!entry.isFile()) continue;
      const manifestId = entry.name.slice(12, -4);
      const app = await readLimited(path.join(directory, entry.name))
        .then(parseVdf).then(value => value.appstate).catch(() => null);
      if (!app || app.appid !== manifestId || !app.name) continue;
      const installDirectory = joinUnder(path.join(directory, 'common'), app.installdir);
      const state = Number(app.stateflags);
      if (Number.isFinite(state) && !(state & 4)) continue;
      const cache = path.join(root, 'appcache', 'librarycache');
      const image = await firstFile([
        path.join(cache, app.appid + '_library_600x900.jpg'),
        path.join(cache, app.appid + '_header.jpg'),
        path.join(cache, app.appid, 'library_600x900.jpg'),
        path.join(cache, app.appid, 'header.jpg'),
      ]);
      games.push({ id: 'steam:' + app.appid, name: app.name, launcher: 'steam', installDirectory, image, uri: 'steam://rungameid/' + app.appid, nativeId: app.appid });
    }
  }
  return games;
}

async function findEpic(env) {
  const directory = candidate(env.ProgramData || env.PROGRAMDATA, 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
  const files = await entries(directory, /\.item$/iu);
  const games = [];
  for (const file of files) {
    if (!file.isFile()) continue;
    const manifest = await readLimited(path.join(directory, file.name))
      .then(contents => JSON.parse(contents.replace(/^\uFEFF/u, ''))).catch(() => null);
    if (!manifest || !manifest.AppName || !manifest.DisplayName ||
        manifest.bIsIncompleteInstall || manifest.bIsApplication === false) continue;
    const installDirectory = localPath(manifest.InstallLocation);
    const executable = joinUnder(installDirectory, manifest.LaunchExecutable);
    if (!installDirectory || !await existingFile(executable)) continue;
    const appName = encodeURIComponent(manifest.AppName);
    games.push({ id: 'epic:' + appName, name: manifest.DisplayName, launcher: 'epic', installDirectory, executable, uri: 'com.epicgames.launcher://apps/' + appName + '?action=launch&silent=true' });
  }
  return games;
}

async function findRegistryGames(data) {
  const games = [];
  for (const item of list(data.gog)) {
    if (!/^\d+$/u.test(item.gameID) || !item.gameName) continue;
    const installDirectory = localPath(item.path);
    const rawExecutable = item.exe || item.executable;
    const executable = localPath(rawExecutable) || joinUnder(installDirectory, rawExecutable);
    if (!installDirectory || !executable || !/\.exe$/iu.test(executable) ||
        !isWithin(installDirectory, executable) || !await existingFile(executable)) continue;
    games.push({ id: 'gog:' + item.gameID, name: item.gameName, launcher: 'gog', executable, installDirectory });
  }
  for (const item of list(data.ubisoft)) {
    const id = item.PSChildName;
    if (!/^\d+$/u.test(id)) continue;
    const installDirectory = localPath(item.InstallDir);
    const entry = list(data.uninstall).find(candidate => candidate.PSChildName === 'Uplay Install ' + id);
    const name = item.DisplayName || entry?.DisplayName;
    if (!installDirectory || !name) continue;
    const iconExecutable = executableFromIcon(entry?.DisplayIcon);
    const executable = iconExecutable && isWithin(installDirectory, iconExecutable) ? iconExecutable : null;
    games.push({ id: 'ubisoft:' + id, name, launcher: 'ubisoft', executable, installDirectory, uri: 'uplay://launch/' + id + '/0' });
  }
  for (const item of list(data.uninstall)) {
    const installDirectory = localPath(item.InstallLocation);
    const executable = executableFromIcon(item.DisplayIcon);
    const eaGame = /electronic arts/iu.test(item.Publisher || '') && /\\EA Games\\/iu.test(item.InstallLocation || '');
    const blizzardGame = /blizzard|battle\.net/iu.test(item.Publisher || '') &&
      /^(Diablo|Hearthstone|Overwatch|World of Warcraft|StarCraft|Warcraft|Heroes of the Storm|Call of Duty)(?:\b|$)/iu.test(item.DisplayName || '');
    if ((!eaGame && !blizzardGame) || !item.DisplayName || !installDirectory || !executable ||
        !isWithin(installDirectory, executable) || !await existingFile(executable) ||
        /unins|uninstall|setup|update|maintenance/iu.test(path.basename(executable))) continue;
    const launcher = eaGame ? 'ea' : 'battle-net';
    const id = launcher + ':' + encodeURIComponent(item.PSChildName || item.DisplayName);
    games.push({ id, name: item.DisplayName, launcher, executable, installDirectory });
  }
  return games;
}

async function findXbox(data) {
  const games = [];
  for (const volume of list(data.volumes).filter(volume => /^[A-Z]:$/iu.test(volume))) {
    const root = path.join(volume + path.sep, 'XboxGames');
    for (const entry of await entries(root, /./u)) {
      if (!entry.isDirectory()) continue;
      const installDirectory = path.join(root, entry.name, 'Content');
      const configuration = await readLimited(path.join(installDirectory, 'MicrosoftGame.config')).catch(() => null);
      const identity = configuration && /<Identity\b[^>]*\bName\s*=\s*["']([A-Za-z0-9._-]+)["']/iu.exec(configuration)?.[1];
      if (!identity) continue;
      const application = list(data.xbox).find(item => item.AppID?.split('_')[0] === identity &&
        /^[A-Za-z0-9._-]+![A-Za-z0-9._-]+$/u.test(item.AppID));
      if (!application) continue;
      const filename = /<Executable\b[^>]*\bName\s*=\s*["']([^"']+\.exe)["']/iu.exec(configuration)?.[1];
      games.push({ id: 'xbox:' + identity, name: application.Name || entry.name, launcher: 'xbox', installDirectory, executable: joinUnder(installDirectory, filename), appUserModelId: application.AppID });
    }
  }
  return games;
}

async function readCatalog(data, env = process.env) {
  const paths = launcherCandidates(env);
  if (localPath(data.steam)) paths.steam.unshift(path.join(localPath(data.steam), 'steam.exe'));
  const launchers = Object.fromEntries(await Promise.all(
    Object.entries(paths).map(async ([id, options]) => [id, await firstFile(options)]),
  ));
  if (list(data.xbox).some(item => /^Microsoft\.GamingApp_/u.test(item.AppID || ''))) {
    launchers.xbox = 'ms-xbox:';
  }
  const discoveries = await Promise.all([findSteam(data, launchers.steam), findEpic(env), findRegistryGames(data), findXbox(data)]);
  const games = [...new Map(discoveries.flat().map(game => [game.id, game])).values()];
  const sources = Object.entries(SOURCE_NAMES).map(([id, name]) => ({
    id,
    name,
    status: games.some(game => game.launcher === id) || id === 'manual' ? 'ready' : launchers[id] ? 'detected' : 'absent',
  }));
  return { games, sources, launchers };
}

module.exports = { SOURCE_NAMES, parseVdf, readCatalog, launcherCandidates, firstFile, localPath };
