const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const version = '3.14.11';
const filename = 'python-' + version + '-amd64.exe';
const url = 'https://www.python.org/ftp/python/' + version + '/' + filename;
// Microsoft WinGet manifest Python.Python.3.14, Windows x64.
const checksum = '6151191bc5710e215e92edd214056313415330105e563c8028b78054539dabae';
const size = 33396784;

function createPythonDownload({ downloads, confirm, permissions, shell, request = fetch }) {
  let busy = false;
  return async function downloadPython(install) {
    if (busy) throw new Error('Já há um pedido de Python em andamento.');
    const stop = permissions.signal();
    function check() {
      stop.throwIfAborted();
      permissions.assertActive();
      permissions.requireCapability('services:open');
      if (install) permissions.requireCapability('apps:open');
    }
    check();
    busy = true;
    let file;
    let target;
    let complete = false;
    try {
      const action = install ? 'Baixar e abrir o instalador do Python?' : 'Baixar o instalador do Python?';
      if (!await confirm(action, 'Python ' + version + ' para Windows x64, 32 MiB\n' + url +
          '\nDestino: ' + downloads + (install ? '\nConclua a instalação na janela do Python.' : ''))) {
        return 'Pedido cancelado.';
      }
      check();
      const signal = AbortSignal.any([stop, AbortSignal.timeout(120000)]);
      const response = await request(url, { signal, redirect: 'error' });
      if (!response.ok || !response.body) throw new Error('O site do Python retornou HTTP ' + response.status + '.');
      const hash = createHash('sha256');
      const parts = [];
      let length = 0;
      for await (const chunk of response.body) {
        length += chunk.length;
        if (length > size) throw new Error('Tamanho inesperado do instalador.');
        hash.update(chunk);
        parts.push(chunk);
      }
      if (length !== size || hash.digest('hex') !== checksum) {
        throw new Error('O instalador falhou na verificação de integridade.');
      }
      check();
      target = path.join(downloads, filename);
      try {
        file = await fs.open(target, 'wx');
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        target = path.join(downloads, filename.replace('.exe', '-' + randomUUID().slice(0, 8) + '.exe'));
        file = await fs.open(target, 'wx');
      }
      await file.writeFile(Buffer.concat(parts), { signal });
      await file.close();
      check();
      if (createHash('sha256').update(await fs.readFile(target)).digest('hex') !== checksum) {
        throw new Error('A cópia salva falhou na verificação de integridade.');
      }
      check();
      complete = true;
      const saved = 'Baixei e verifiquei o instalador do Python ' + version + ' em ' + target + '.';
      if (!install) return saved;
      const reason = await shell.openPath(target);
      if (reason) throw new Error(saved + ' Não consegui abri-lo. ' + reason);
      return saved + ' Abri o instalador. Conclua a instalação na janela do Python.';
    } catch (error) {
      if (stop.aborted) throw new Error('Download interrompido pela parada de emergência.');
      if (error.name === 'TimeoutError' || error.message === 'fetch failed') {
        throw new Error('Falha na conexão com www.python.org. Confira a internet e tente novamente.');
      }
      throw error;
    } finally {
      if (file && !complete) {
        await file.close().catch(() => {});
        await fs.unlink(target).catch(() => {});
      }
      busy = false;
    }
  };
}

module.exports = { createPythonDownload };
