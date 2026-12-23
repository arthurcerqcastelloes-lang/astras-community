'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const test = require('node:test');
const yazl = require('yazl');
const { createInventory, parseWindowsZone } = require('../desktop/inventory.cjs');

async function fixture(context, options = {}) {
  const base = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'astras-inventory-'));
  const root = path.join(base, 'pasta');
  await fs.mkdir(root);
  context.after(() => fs.rm(base, { recursive: true, force: true }));
  const confirmations = [];
  const inventory = createInventory({
    getScope(id, { write }) {
      assert.equal(id, 'scope');
      if (write && options.readOnly) throw new Error('Esta pasta só permite leitura.');
      return { id, path: root, access: options.readOnly ? 'read' : 'write' };
    },
    confirm: async (...details) => {
      confirmations.push(details);
      return options.confirm ? options.confirm(root) : true;
    },
    getSignal: () => options.signal
  });
  return {
    root, base, confirmations,
    invoke: (action, payload = {}) => inventory.invoke(`inventory:${action}`, { scopeId: 'scope', ...payload })
  };
}

async function zipBytes(items) {
  const zip = new yazl.ZipFile();
  const output = (async () => {
    const chunks = [];
    for await (const chunk of zip.outputStream) chunks.push(chunk);
    return Buffer.concat(chunks);
  })();
  for (const { name, contents = 'dados', mode, compress = false } of items) {
    zip.addBuffer(Buffer.from(contents), name, { mode, compress });
  }
  zip.end();
  return output;
}

test('inventário local encontra espaço, arquivos antigos, caches e cópias por conteúdo', async context => {
  const { root, invoke, confirmations } = await fixture(context, { readOnly: true });
  await fs.mkdir(path.join(root, 'cache'));
  await fs.mkdir(path.join(root, 'vazio'));
  await fs.writeFile(path.join(root, 'cópia.txt'), 'test');
  await fs.writeFile(path.join(root, 'antigo.txt'), 'test');
  await fs.writeFile(path.join(root, 'igual-tamanho.txt'), 'word');
  await fs.writeFile(path.join(root, 'cache', 'download.tmp'), 'download temporário');
  const old = new Date('2021-02-03T12:00:00Z');
  await fs.utimes(path.join(root, 'antigo.txt'), old, old);
  const result = await invoke('scan', { findDuplicates: true, path: '.' });
  assert.equal(result.summary.files, 4);
  assert.equal(result.summary.folders, 2);
  assert.equal(result.largest[0].path, 'cache/download.tmp');
  assert.equal(result.old[0].path, 'antigo.txt');
  assert.deepEqual(result.empty, [{ path: 'vazio' }]);
  assert.equal(result.cache[0].path, 'cache/download.tmp');
  assert.equal(result.duplicates[0].savings, 4);
  assert.deepEqual([...result.duplicates[0].paths].sort(), ['antigo.txt', 'cópia.txt']);
  assert.equal(confirmations.length, 0);
});

test('ZIP real preserva arquivos e pastas vazias sem sobrescrever destinos', async context => {
  const { root, invoke, confirmations } = await fixture(context);
  await fs.mkdir(path.join(root, 'projeto', 'vazio'), { recursive: true });
  await fs.writeFile(path.join(root, 'projeto', 'notas.txt'), 'conteúdo');
  await fs.writeFile(path.join(root, 'leia-me.txt'), 'segunda seleção');
  const packed = await invoke('pack', { paths: ['projeto', 'leia-me.txt'], output: 'cópia.zip' });
  assert.equal(packed.files, 2);
  assert.ok(packed.bytes > 0);
  const unpacked = await invoke('unpack', { archive: 'cópia.zip', output: 'extraído' });
  assert.equal(unpacked.files, 2);
  assert.equal(await fs.readFile(path.join(root, 'extraído', 'projeto', 'notas.txt'), 'utf8'), 'conteúdo');
  assert.equal(await fs.readFile(path.join(root, 'extraído', 'leia-me.txt'), 'utf8'), 'segunda seleção');
  assert.deepEqual(await fs.readdir(path.join(root, 'extraído', 'projeto', 'vazio')), []);
  await assert.rejects(invoke('pack', { paths: ['projeto'], output: 'cópia.zip' }), /destino já existe/u);
  await assert.rejects(invoke('unpack', { archive: 'cópia.zip', output: 'extraído' }), /destino já existe/u);
  await assert.rejects(invoke('pack', { paths: ['projeto'], output: 'projeto/dentro.zip' }), /fora das pastas/u);
  assert.equal((await fs.readdir(root)).some(name => name.startsWith('.astras-stage-')), false);
  assert.equal(confirmations.length, 2);
});

test('escopo só leitura e confirmação negada não criam saída', async context => {
  const readOnly = await fixture(context, { readOnly: true });
  await fs.writeFile(path.join(readOnly.root, 'nota'), 'nota');
  await assert.rejects(readOnly.invoke('pack', { paths: ['nota'], output: 'novo.zip' }), /só permite leitura/u);
  const denied = await fixture(context, { confirm: () => false });
  await fs.writeFile(path.join(denied.root, 'nota'), 'nota');
  await assert.rejects(denied.invoke('pack', { paths: ['nota'], output: 'novo.zip' }), /cancelada/u);
  assert.deepEqual(await fs.readdir(denied.root), ['nota']);
});

test('ZIPs com travessia de diretório, links e colisões de nomes são recusados antes da confirmação', async context => {
  const { root, invoke, confirmations } = await fixture(context);
  const zip = await zipBytes([{ name: 'xx/entrada.txt' }]);
  for (let offset = zip.indexOf('xx/entrada.txt'); offset >= 0; offset = zip.indexOf('xx/entrada.txt', offset + 1)) {
    zip.write('../entrada.txt', offset);
  }
  const hostile = [
    zip,
    await zipBytes([{ name: 'link.txt', contents: '../outro.txt', mode: 0o120777 }]),
    await zipBytes([{ name: 'Pasta/nova.txt' }, { name: 'pasta/nova.txt' }]),
    await zipBytes([{ name: 'AUX.txt' }]),
    await zipBytes([{ name: 'nó' }, { name: 'nó/arquivo' }])
  ];
  for (let index = 0; index < hostile.length; index += 1) {
    const archive = `hostil-${index}.zip`;
    await fs.writeFile(path.join(root, archive), hostile[index]);
    await assert.rejects(invoke('unpack', { archive, output: 'destino' }), /ZIP|nome inválido/u);
  }
  assert.equal(confirmations.length, 0);
  await assert.rejects(fs.stat(path.join(root, 'destino')), { code: 'ENOENT' });
  await assert.rejects(fs.stat(path.join(root, 'entrada.txt')), { code: 'ENOENT' });
});

test('checksum inválido limpa a extração provisória e não cria destino', async context => {
  const { root, invoke } = await fixture(context);
  const zip = await zipBytes([{ name: 'entrada.txt', contents: 'texto-exclusivo-testado' }]);
  const offset = zip.indexOf('texto-exclusivo-testado');
  assert.ok(offset >= 0);
  zip[offset] = 'V'.charCodeAt(0);
  await fs.writeFile(path.join(root, 'danificado.zip'), zip);
  await assert.rejects(invoke('unpack', { archive: 'danificado.zip', output: 'destino' }), /integridade/u);
  assert.deepEqual(await fs.readdir(root), ['danificado.zip']);
});

test('um ZIP que declara uma expansão acima de 1 GB é recusado sem extrair', async context => {
  const { root, invoke, confirmations } = await fixture(context);
  const zip = await zipBytes([{ name: 'entrada.txt', contents: 'conteúdo'.repeat(400), compress: true }]);
  const central = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  assert.ok(central > 0);
  zip.writeUInt32LE(0x00400000, central + 20);
  zip.writeUInt32LE(0x40000001, central + 24);
  await fs.writeFile(path.join(root, 'expansão.zip'), zip);
  await assert.rejects(invoke('unpack', { archive: 'expansão.zip', output: 'destino' }), /excede 1 GB/u);
  assert.equal(confirmations.length, 0);
  assert.deepEqual(await fs.readdir(root), ['expansão.zip']);
});

test('detecta mudanças durante confirmação e reage ao sinal de emergência', async context => {
  const changed = await fixture(context, {
    async confirm(root) {
      await fs.appendFile(path.join(root, 'entrada.zip'), 'alterado');
      return true;
    }
  });
  await fs.writeFile(path.join(changed.root, 'entrada.zip'), await zipBytes([{ name: 'doc.txt' }]));
  await assert.rejects(changed.invoke('unpack', { archive: 'entrada.zip', output: 'destino' }), /ZIP mudou/u);
  const controller = new AbortController();
  const stopped = await fixture(context, {
    signal: controller.signal,
    confirm() {
      controller.abort();
      return true;
    }
  });
  await fs.writeFile(path.join(stopped.root, 'arquivo.txt'), 'teste');
  await assert.rejects(stopped.invoke('pack', { paths: ['arquivo.txt'], output: 'novo.zip' }), /interrompida/u);
  assert.deepEqual(await fs.readdir(stopped.root), ['arquivo.txt']);
});

test('fonte alterada durante confirmação não publica ZIP parcial', async context => {
  const { root, invoke } = await fixture(context, {
    async confirm(root) {
      await fs.appendFile(path.join(root, 'entrada.txt'), 'modificado');
      return true;
    }
  });
  await fs.writeFile(path.join(root, 'entrada.txt'), 'texto inicial');
  await assert.rejects(invoke('pack', { paths: ['entrada.txt'], output: 'parcial.zip' }), /selecionado mudou/u);
  assert.deepEqual(await fs.readdir(root), ['entrada.txt']);
});
test('links do sistema de arquivos não ampliam a pasta autorizada', { skip: process.platform === 'win32' }, async context => {
  const { root, base, invoke } = await fixture(context);
  await fs.writeFile(path.join(base, 'externo.txt'), 'fora da pasta');
  await fs.symlink(path.join(base, 'externo.txt'), path.join(root, 'link.txt'));
  const result = await invoke('scan', { findDuplicates: true });
  assert.equal(result.summary.files, 0);
  assert.equal(result.summary.skipped, 1);
  await assert.rejects(invoke('pack', { paths: ['link.txt'], output: 'novo.zip' }), /contém um link/u);
  await assert.rejects(invoke('scan', { path: '../' }), /nome inválido/u);
});

test('marca Windows aceita apenas valores ZoneId válidos dentro da seção ZoneTransfer', () => {
  assert.equal(parseWindowsZone(Buffer.from('[Private]\nZoneId=4\n[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=privado\r\n')), 3);
  assert.equal(parseWindowsZone(Buffer.from('\ufeff[ZoneTransfer]\r\nZoneId=4\r\n', 'utf16le')), 4);
  assert.equal(parseWindowsZone(Buffer.from('[ZoneTransfer]\nZoneId=1\nZoneId=3\n')), 3);
  assert.equal(parseWindowsZone(Buffer.from('[ZoneTransfer]\nZoneId=5\nZoneId=3;comentário\n')), null);
  assert.equal(parseWindowsZone(Buffer.from('ZoneId=3\n[Seção]\nZoneId=4\n')), null);
});

test('extração Windows preserva exclusivamente o ZoneId do ZIP', { skip: process.platform !== 'win32' }, async context => {
  const { root, invoke } = await fixture(context);
  const archive = path.join(root, 'entrada.zip');
  await fs.writeFile(archive, await zipBytes([{ name: 'entrada.txt' }]));
  try {
    await fs.writeFile(archive + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=dado privado\r\n');
  } catch (error) {
    if (['ENOENT', 'ENOTSUP', 'EOPNOTSUPP', 'EINVAL'].includes(error.code)) {
      context.skip('A pasta temporária não suporta fluxos NTFS.');
      return;
    }
    throw error;
  }
  await invoke('unpack', { archive: 'entrada.zip', output: 'destino' });
  const extracted = path.join(root, 'destino', 'entrada.txt');
  assert.equal(await fs.readFile(extracted + ':Zone.Identifier', 'utf8'), '[ZoneTransfer]\r\nZoneId=3\r\n');
});
