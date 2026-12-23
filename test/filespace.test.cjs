const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { createFilespace } = require('../desktop/filespace.cjs');

async function fixture(t, options = {}) {
  const root = await fs.mkdtemp(path.join(await fs.realpath(tmpdir()), 'astras-file-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dataDir = path.join(root, 'data');
  const from = path.join(root, 'from');
  const to = path.join(root, 'to');
  await Promise.all([from, to, dataDir].map(dir => fs.mkdir(dir)));
  const consents = [];
  const opened = [];
  const grants = new Map([['from', { path: from, label: 'Origem', access: options.access ?? 'write' }],
    ['to', { path: to, label: 'Destino', access: 'write' }]]);
  const create = () => createFilespace({ dataDir, getScope(id, { write }) {
    const scope = grants.get(id);
    if (!scope) throw new Error('Escopo revogado');
    if (write && scope.access !== 'write') throw new Error('Permissão de leitura');
    return { id, ...scope };
  }, confirm: async (...args) => {
    consents.push(args);
    return options.confirm ? options.confirm(...args) : true;
  }, shell: { openPath: async value => { opened.push(value); return ''; } } });
  return { root, from, to, dataDir, create, api: create(), grants, consents, opened };
}

function run(api, action, payload, context) { return api.invoke(`filespace:${action}`, payload, context); }

async function apply(api, payload) {
  const plan = await run(api, 'plan', { scopeId: 'from', ...payload });
  return run(api, 'commit', { id: plan.id });
}

test('navega e pesquisa por nome, extensão, data, tamanho e texto local', async t => {
  const { api, from, opened } = await fixture(t);
  await fs.mkdir(path.join(from, 'Notas'));
  await fs.writeFile(path.join(from, 'Notas', 'Álbum.TXT'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Reunião da equipe', 'utf16le')]));
  await fs.writeFile(path.join(from, 'leia.md'), 'Outro texto');
  await fs.writeFile(path.join(from, 'script.ps1'), 'echo local');
  const listing = await run(api, 'list', { scopeId: 'from' });
  assert.equal(listing.entries[0].type, 'directory');
  assert.equal(listing.parent, null);
  const listingNested = await run(api, 'list', { scopeId: 'from', path: 'Notas' });
  assert.equal(listingNested.parent, '');
  assert.equal(listingNested.entries[0].extension, '.txt');
  const result = await run(api, 'search', { scopeId: 'from', query: 'album', extension: '.txt', minBytes: 5,
    maxBytes: 80, modifiedAfter: '2000-01-01', modifiedTo: '2099-01-01', content: 'reuniao' });
  assert.deepEqual(result.entries.map(item => item.path), ['Notas/Álbum.TXT']);
  assert.equal((await run(api, 'search', { scopeId: 'from', modifiedTo: '2000-01-01' })).entries.length, 0);
  await run(api, 'open', { scopeId: 'from', path: 'Notas' });
  assert.deepEqual(opened, [path.join(from, 'Notas')]);
  await assert.rejects(run(api, 'open', { scopeId: 'from', path: 'script.ps1' }), /Explorador/);
});

test('rejeita travessia de caminhos, caminhos absolutos, nomes reservados, ADS, links e vínculos físicos', async t => {
  const { api, from, to } = await fixture(t);
  for (const candidate of ['../to', 'a/../b', '\\servidor\\pasta', 'C:\\pasta', 'a:segredo', 'COM1.txt', 'NUl.doc', 'termina.']) {
    await assert.rejects(run(api, 'list', { scopeId: 'from', path: candidate }), /válido/);
  }
  await fs.writeFile(path.join(to, 'segredo.txt'), 'fora de alcance');
  try {
    await fs.symlink(to, path.join(from, 'ponte'), 'junction');
    await fs.link(path.join(to, 'segredo.txt'), path.join(from, 'apontador.txt'));
  } catch (error) {
    if (['EPERM', 'ENOSYS', 'ENOTSUP'].includes(error.code)) return t.skip('O sistema de arquivos de teste não admite vínculos.');
    throw error;
  }
  assert.deepEqual((await run(api, 'search', { scopeId: 'from', query: 'segredo' })).entries, []);
  await assert.rejects(run(api, 'open', { scopeId: 'from', path: 'ponte' }), /vínculo/);
  await assert.rejects(run(api, 'plan', { scopeId: 'from', operation: 'quarantine', paths: ['apontador.txt'] }), /vínculo/);
});

test('preparar é somente leitura, confirmação pode cancelar e consentimento não sobrevive à revogação', async t => {
  const { api, from, consents } = await fixture(t, { confirm: () => false });
  const plan = await run(api, 'plan', { scopeId: 'from', operation: 'mkdir', name: 'Nova' });
  assert.deepEqual(await fs.readdir(from), []);
  await assert.rejects(run(api, 'commit', { planId: plan.id }), /cancelada/);
  assert.equal(consents.length, 1);
  assert.deepEqual(await fs.readdir(from), []);
  await assert.rejects(run(api, 'commit', { planId: plan.id }), /inexistente/);
  let revoke;
  const other = await fixture(t, { confirm: () => { revoke(); return true; } });
  revoke = () => other.grants.delete('from');
  await assert.rejects(apply(other.api, { operation: 'mkdir', name: 'Vedada' }), /revogado/);
  assert.deepEqual(await fs.readdir(other.from), []);
});

test('prévia, renomeação em lote com extensões e desfazimento usam os caminhos exatos', async t => {
  const { api, from, consents } = await fixture(t);
  await fs.writeFile(path.join(from, 'A.TXT'), 'A');
  await fs.writeFile(path.join(from, 'B.md'), 'B');
  const plan = await run(api, 'plan', { scopeId: 'from', operation: 'rename', paths: ['A.TXT', 'B.md'], prefix: 'Projeto' });
  assert.deepEqual(plan.steps.map(item => [item.from, item.to]), [['A.TXT', 'Projeto-01.TXT'], ['B.md', 'Projeto-02.md']]);
  assert.deepEqual((await fs.readdir(from)).sort(), ['A.TXT', 'B.md']);
  const result = await run(api, 'commit', { planId: plan.id });
  assert.equal(result.status, 'completed');
  assert.equal(consents.length, 1);
  assert.equal(await fs.readFile(path.join(from, 'Projeto-01.TXT'), 'utf8'), 'A');
  await run(api, 'restore', { id: result.id });
  assert.deepEqual((await fs.readdir(from)).sort(), ['A.TXT', 'B.md']);
});

test('evita alterações parciais quando uma colisão ou mudança já existe antes da execução', async t => {
  const { api, from } = await fixture(t);
  await fs.writeFile(path.join(from, 'a.txt'), 'original');
  await fs.writeFile(path.join(from, 'b.txt'), 'segundo');
  await fs.mkdir(path.join(from, 'destino'));
  const payload = { scopeId: 'from', operation: 'move', paths: ['a.txt', 'b.txt'], destination: 'destino' };
  let plan = await run(api, 'plan', payload);
  await fs.writeFile(path.join(from, 'destino', 'b.txt'), 'colisão');
  await assert.rejects(run(api, 'commit', { id: plan.id }), /já existe/);
  assert.equal(await fs.readFile(path.join(from, 'a.txt'), 'utf8'), 'original');
  assert.equal(await fs.readFile(path.join(from, 'destino', 'b.txt'), 'utf8'), 'colisão');
  await fs.rm(path.join(from, 'destino', 'b.txt'));
  plan = await run(api, 'plan', payload);
  await fs.appendFile(path.join(from, 'b.txt'), '/edição');
  await assert.rejects(run(api, 'commit', { id: plan.id }), /mudou/);
  assert.deepEqual(await fs.readdir(path.join(from, 'destino')), []);
});

test('quarentena persiste entre instâncias e restaura sem sobrescrever arquivos', async t => {
  const { api, create, from, dataDir } = await fixture(t);
  await fs.writeFile(path.join(from, 'seguro.txt'), 'auditar');
  const result = await apply(api, { operation: 'quarantine', paths: ['seguro.txt'] });
  assert.equal(result.canRestore, true);
  assert.deepEqual(await fs.readdir(from), []);
  assert.equal(await fs.readFile(path.join(dataDir, 'filespace-quarantine', result.id, '000'), 'utf8'), 'auditar');
  const next = create();
  assert.equal((await run(next, 'history')).entries[0].id, result.id);
  await fs.writeFile(path.join(from, 'seguro.txt'), 'novo conteúdo');
  await assert.rejects(run(next, 'restore', { id: result.id }), /já existe/);
  assert.equal(await fs.readFile(path.join(from, 'seguro.txt'), 'utf8'), 'novo conteúdo');
  await fs.rm(path.join(from, 'seguro.txt'));
  const restored = await run(next, 'restore', { id: result.id });
  assert.equal(restored.status, 'restored');
  assert.equal(restored.canRestore, false);
  assert.equal(await fs.readFile(path.join(from, 'seguro.txt'), 'utf8'), 'auditar');
});

test('copia pastas entre duas autorizações sem escrever na origem de leitura', async t => {
  const { api, from, to } = await fixture(t, { access: 'read' });
  await fs.mkdir(path.join(from, 'Projeto', 'Parte'), { recursive: true });
  await fs.writeFile(path.join(from, 'Projeto', 'Parte', 'a.txt'), 'imutável');
  const plan = await run(api, 'plan', { scopeId: 'from', destinationScopeId: 'to', operation: 'copy', paths: ['Projeto'] });
  const copied = await run(api, 'commit', { id: plan.id });
  assert.equal(copied.status, 'completed');
  assert.equal(await fs.readFile(path.join(to, 'Projeto', 'Parte', 'a.txt'), 'utf8'), 'imutável');
  assert.equal(await fs.readFile(path.join(from, 'Projeto', 'Parte', 'a.txt'), 'utf8'), 'imutável');
  await run(api, 'restore', { id: copied.id });
  assert.deepEqual(await fs.readdir(to), []);
  await assert.rejects(run(api, 'plan', { scopeId: 'from', destinationScopeId: 'to', operation: 'move', paths: ['Projeto'] }), /leitura/);
});

test('organização cria somente as categorias da prévia e desfaz itens na ordem inversa', async t => {
  const { api, from } = await fixture(t);
  await fs.writeFile(path.join(from, 'a.txt'), 'nota');
  await fs.writeFile(path.join(from, 'b.PNG'), 'imagem');
  const plan = await run(api, 'plan', { scopeId: 'from', operation: 'organize', paths: ['a.txt', 'b.PNG'] });
  assert.deepEqual(plan.steps.map(item => item.to), ['Documentos', 'Documentos/a.txt', 'Imagens', 'Imagens/b.PNG']);
  const result = await run(api, 'commit', { id: plan.id });
  assert.equal(result.status, 'completed');
  assert.equal(await fs.readFile(path.join(from, 'Documentos', 'a.txt'), 'utf8'), 'nota');
  await run(api, 'restore', { id: result.id });
  assert.deepEqual((await fs.readdir(from)).sort(), ['a.txt', 'b.PNG']);
});

test('cria texto novo e preserva arquivo posteriormente modificado', async t => {
  const { api, from } = await fixture(t);
  const created = await apply(api, { operation: 'write', name: 'diario.txt', content: 'Minha nota' });
  assert.equal(await fs.readFile(path.join(from, 'diario.txt'), 'utf8'), 'Minha nota');
  assert.equal((await fs.readdir(from)).length, 1);
  await fs.appendFile(path.join(from, 'diario.txt'), ' e minha edição');
  await assert.rejects(run(api, 'restore', { id: created.id }), /mudou/);
  assert.equal(await fs.readFile(path.join(from, 'diario.txt'), 'utf8'), 'Minha nota e minha edição');
});

test('agente só pode criar pasta de primeiro nível e respeita cancelamento', async t => {
  const { api, from, consents } = await fixture(t);
  const output = await api.executeAuthorized({ scopeId: 'from', operation: 'mkdir', name: 'Trabalho' });
  assert.equal(output.created, true);
  assert.equal(consents.length, 0);
  assert.equal((await fs.lstat(path.join(from, 'Trabalho'))).isDirectory(), true);
  await assert.rejects(api.executeAuthorized({ scopeId: 'from', operation: 'move', name: 'Trabalho' }), /revisão/);
  await assert.rejects(api.executeAuthorized({ scopeId: 'from', operation: 'mkdir', name: 'Outra', destination: 'Trabalho' }), /revisão/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(api.executeAuthorized({ scopeId: 'from', operation: 'mkdir', name: 'Outra' }, { signal: controller.signal }), { name: 'AbortError' });
  assert.deepEqual(await fs.readdir(from), ['Trabalho']);
});
