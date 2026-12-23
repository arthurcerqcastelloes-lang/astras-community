import { build, Platform } from 'electron-builder';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { getMakeNsisPath } = require('app-builder-lib/out/toolsets/windows.js');
const project = fileURLToPath(new URL('../', import.meta.url));
const { version } = JSON.parse(await readFile(path.join(project, 'package.json'), 'utf8'));
const signed = process.argv.slice(2).includes('--signed');
const output = path.join(project, signed ? 'release/signed' : 'release');
const app = path.join(output, 'win-unpacked');
const config = {};
let installerOnly = false;
for (const argument of process.argv.slice(2)) {
  if (argument === '--signed') continue;
  if (argument === '--installer-only') { installerOnly = true; continue; }
  const key = '--config.electronDist=';
  if (!argument.startsWith(key)) throw new Error('Opção de compilação desconhecida: ' + argument);
  config.electronDist = path.resolve(argument.slice(key.length));
}
const thumbprint = process.env.ASTRAS_SIGN_THUMBPRINT?.replaceAll(' ', '');
function signAndVerify(file) {
  const tool = process.env.ASTRAS_SIGNTOOL || 'signtool.exe';
  execFileSync(tool, ['sign', '/sha1', thumbprint, '/fd', 'SHA256',
    '/tr', 'http://timestamp.digicert.com', '/td', 'SHA256', file], { stdio: 'inherit' });
  execFileSync(tool, ['verify', '/pa', '/all', '/tw', file], { stdio: 'inherit' });
}
if (signed) {
  if (!/^[a-f0-9]{40}$/i.test(thumbprint || '')) {
    throw new Error('Defina ASTRAS_SIGN_THUMBPRINT com a impressão digital do certificado de assinatura de código.');
  }
  if (process.platform !== 'win32') throw new Error('A assinatura com SignTool requer Windows.');
  config.directories = { output };
  config.afterPack = async ({ appOutDir }) => signAndVerify(path.join(appOutDir, 'ASTRAS.exe'));
}
const ffmpegDir = path.join(project, 'resources', 'ffmpeg');
const executable = path.join(ffmpegDir, 'ffmpeg.exe');
const metadata = JSON.parse(await readFile(path.join(ffmpegDir, 'BUILDINFO.json'), 'utf8'));
if (process.platform === 'win32') {
  await copyFile(path.join(project, 'node_modules', '@seankit', 'ffmpeg-win32-x64', 'bin', 'ffmpeg.exe'), executable);
}
if (createHash('sha256').update(await readFile(executable)).digest('hex') !== metadata.binary.sha256) {
  throw new Error('FFmpeg incompatível com o manifesto de compilação.');
}
const { Arch } = require('electron-builder');
await build({ targets: Platform.WINDOWS.createTarget(installerOnly ? 'dir' : 'zip', Arch.x64), publish: 'never', config });

function nsisPath(filename) {
  return filename.replaceAll('$', '$$').replaceAll('"', '$\\"');
}

const entries = await readdir(app, { recursive: true, withFileTypes: true });
const files = entries.filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name));
const folders = entries.filter(entry => entry.isDirectory()).map(entry => path.join(entry.parentPath, entry.name));
function relative(filename) { return nsisPath(path.relative(app, filename).replaceAll(path.sep, '\\')); }
const payload = folders.sort().map(folder => `CreateDirectory "$INSTDIR\\${relative(folder)}"`);
for (const file of files.sort()) {
  const directory = path.dirname(file);
  payload.push(directory === app ? 'SetOutPath "$INSTDIR"' : `SetOutPath "$INSTDIR\\${relative(directory)}"`);
  payload.push(`File "${nsisPath(file)}"`);
}
const cleanup = files.map(file => `Delete "$INSTDIR\\${relative(file)}"`);
for (const folder of folders.sort((a, b) => b.length - a.length)) cleanup.push(`RMDir "$INSTDIR\\${relative(folder)}"`);

const installer = path.join(output, `ASTRAS-${version}-Instalador-x64.exe`);
const script = path.join(output, 'astras-installer.nsi');
const template = await readFile(path.join(project, 'resources', 'installer.nsi'), 'utf8');
await writeFile(script, '\uFEFF' + template
  .replaceAll('@OUTPUT@', () => nsisPath(installer))
  .replaceAll('@ICON@', () => nsisPath(path.join(project, 'resources', 'icon.ico')))
  .replaceAll('@VERSION@', () => version)
  .replace('@PAYLOAD@', () => payload.join('\n'))
  .replace('@CLEANUP@', () => cleanup.join('\n')), 'utf8');

const tool = process.env.ASTRAS_MAKENSIS
  ? { path: path.resolve(process.env.ASTRAS_MAKENSIS) }
  : await getMakeNsisPath('0.0.0');
await new Promise((resolve, reject) => {
  const child = spawn(tool.path, [script], { cwd: project, env: { ...process.env, ...tool.env }, stdio: 'inherit' });
  child.once('error', reject);
  child.once('exit', code => code === 0 ? resolve() : reject(new Error('NSIS encerrou com código ' + code)));
});
if (signed) signAndVerify(installer);
