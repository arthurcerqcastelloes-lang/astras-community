'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createAI } = require('../desktop/ai.cjs');
const { createCredentials } = require('../desktop/credentials.cjs');

const sampleKey = 'mock-api-key';
const mockStorage = {
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => 'gnome_libsecret',
  encryptString: () => Buffer.from('stored-token'),
  decryptString: (data) => data.equals(Buffer.from('stored-token')) ? sampleKey : ''
};

function folder(owner) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'astras-ai-'));
  owner.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const response = (content) => new Response(JSON.stringify(content), {
  headers: { 'Content-Type': 'application/json' }
});

const providers = [
  {
    id: 'openai', url: 'https://api.openai.com/v1/chat/completions', key: 'Authorization',
    encodedImage: (body) => body.messages[1].content[1].image_url.url,
    output: { choices: [{ message: { content: 'Resposta OpenAI' } }] }
  },
  {
    id: 'openrouter', url: 'https://openrouter.ai/api/v1/chat/completions', key: 'Authorization',
    encodedImage: (body) => body.messages[1].content[1].image_url.url,
    output: { choices: [{ message: { content: 'Resposta OpenRouter' } }] }
  },
  {
    id: 'anthropic', url: 'https://api.anthropic.com/v1/messages', key: 'x-api-key',
    encodedImage: (body) => body.messages[0].content[1].source.data,
    output: { content: [{ type: 'text', text: 'Resposta Anthropic' }] }
  },
  {
    id: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent', key: 'x-goog-api-key',
    encodedImage: (body) => body.contents[0].parts[1].inlineData.data,
    output: { candidates: [{ content: { parts: [{ thought: true, text: 'Raciocínio interno' }, { text: 'Resposta Gemini' }] } }] }
  },
  {
    id: 'ollama', url: 'http://127.0.0.1:11434/api/chat',
    encodedImage: (body) => body.messages[1].images[0],
    output: { message: { content: 'Resposta Ollama' } }
  },
  {
    id: 'local', url: 'http://127.0.0.1:6444/v1/chat/completions', endpoint: 'http://127.0.0.1:6444/v1',
    model: 'simulado-local',
    encodedImage: (body) => body.messages[1].content[1].image_url.url,
    output: { choices: [{ message: { content: 'Resposta local' } }] }
  }
];

test('os seis conectores convertem texto e imagem no formato HTTP correto', async (testContext) => {
  for (const provider of providers) {
    await testContext.test(provider.id, async (childTest) => {
      const attachment = { name: 'imagem.png', mime: 'image/png', data: 'dGVzdA==' };
      const settings = {
        provider: provider.id, model: provider.model, rememberHistory: false, autoModel: true,
        localEndpoint: provider.endpoint, userName: 'Ana', personality: { profile: 'casual' }
      };
      const dataDir = folder(childTest);
      const ai = createAI({
        dataDir, getSettings: () => settings, safeStorage: mockStorage,
        fetch: async (url, request) => {
          assert.equal(url, provider.url);
          assert.equal(request.redirect, 'error');
          assert.equal(request.method, 'POST');
          if (provider.key) assert.match(request.headers[provider.key], /mock-api-key/u);
          const body = JSON.parse(request.body);
          assert.match(provider.encodedImage(body), /dGVzdA==$/u);
          assert.match(request.body, /somente dados/u);
          assert.match(request.body, /português brasileiro/u);
          assert.match(request.body, /Ana/u);
          return response(provider.output);
        }
      });
      if (provider.key) await ai.invoke('ai:credential', { provider: provider.id, key: sampleKey });
      const result = await ai.invoke('ai:send', {
        message: 'Analise a imagem e o texto',
        attachments: [{ name: 'contexto.md', mime: 'text/markdown', text: 'Conteúdo do projeto' }, attachment]
      });
      assert.match(result.reply, /^Resposta/u);
      assert.equal(result.provider, provider.id);
      const { messages } = await ai.invoke('ai:history');
      assert.equal(messages.length, 2);
      assert.equal(messages[0].content, 'Analise a imagem e o texto');
      assert.ok(!JSON.stringify(messages).includes(attachment.data));
      assert.ok(!fs.existsSync(path.join(dataDir, 'conversation.json')));
    });
  }
});

test('o histórico opcional persiste só mensagens e pode ser apagado', async (context) => {
  const dataDir = folder(context);
  const settings = { provider: 'ollama', rememberHistory: true };
  const options = {
    dataDir, getSettings: () => settings, fetch: async () => response({ message: { content: 'Olá.' } })
  };
  const ai = createAI(options);
  await ai.invoke('ai:send', { message: 'Bom dia', attachments: [{ name: 'privado.txt', text: 'anexo privado' }] });
  const restarted = createAI(options);
  assert.equal((await restarted.invoke('ai:history')).messages.length, 2);
  assert.ok(!fs.readFileSync(path.join(dataDir, 'conversation.json'), 'utf8').includes('anexo privado'));
  await restarted.invoke('ai:clear');
  assert.equal((await createAI(options).invoke('ai:history')).messages.length, 0);
});

test('a conversa segue a concordância da voz sem atribuir gênero à pessoa', async (context) => {
  const dataDir = folder(context);
  const settings = { provider: 'ollama', userName: 'Ariel' };
  let system;
  const ai = createAI({
    dataDir, getSettings: () => settings,
    fetch: async (_url, { body }) => {
      system = JSON.parse(body).messages[0].content;
      return response({ message: { content: 'Como posso ajudar?' } });
    },
  });
  for (const [agreement, expected] of [
    ['feminine', /“estou pronta” e “obrigada”/u],
    ['masculine', /“estou pronto” e “obrigado”/u],
    ['neutral', /“já posso começar” e “agradeço”/u],
    [undefined, /“já posso começar” e “agradeço”/u],
  ]) {
    settings.voiceAgreement = agreement;
    await ai.invoke('ai:send', { message: 'Oi' });
    assert.match(system, expected);
    assert.match(system, /Use "Ariel" para se dirigir à pessoa/u);
    assert.match(system, /Não infira o gênero da pessoa pelo nome, pela voz ou pelo perfil/u);
  }
});

test('a análise transitória omite conversa, nome e contexto do projeto', async (context) => {
  const dataDir = folder(context);
  const settings = {
    provider: 'ollama', rememberHistory: true, userName: 'Nome privado', projectContext: 'Contexto privado',
    voiceAgreement: 'feminine',
  };
  let request;
  const ai = createAI({
    dataDir, getSettings: () => settings,
    fetch: async (_url, options) => {
      request = JSON.parse(options.body);
      return response({ message: { content: 'Análise concluída.' } });
    }
  });
  await ai.invoke('ai:send', { message: 'Entrada privada' });
  await ai.invoke('ai:send', { message: 'Analise o erro', transient: true });
  assert.equal(request.messages.length, 2);
  assert.equal(request.messages[1].content, 'Analise o erro');
  assert.doesNotMatch(JSON.stringify(request), /privad/u);
  assert.doesNotMatch(request.messages[0].content, /concordância no feminino/u);
  assert.equal((await ai.invoke('ai:history')).messages[0].content, 'Entrada privada');
});

test('o planejamento aceita alternativas válidas e ignora histórico de conversa', async (context) => {
  const action = { id: 'inspectSystem', fields: [], description: 'Consultar sistema' };
  const expected = { steps: [{ action: action.id, payload: {}, fallback: { action: action.id, payload: {} } }] };
  const dataDir = folder(context);
  const ai = createAI({
    dataDir,
    getSettings: () => ({ provider: 'ollama', rememberHistory: true, voiceAgreement: 'feminine' }),
    fetch: async (_url, options) => {
      const body = JSON.parse(options.body);
      if (body.format !== 'json') return response({ message: { content: 'Olá' } });
      assert.equal(body.messages.length, 2);
      assert.match(body.messages[0].content, /inspectSystem/u);
      assert.doesNotMatch(body.messages[0].content, /concordância no feminino/u);
      assert.equal(body.messages[1].content, 'Verificar o computador');
      return response({ message: { content: JSON.stringify(expected) } });
    }
  });
  await ai.invoke('ai:send', { message: 'Conteúdo do chat fica fora do plano' });
  assert.deepEqual(await ai.plan('Verificar o computador', [action]), expected);
});

test('rejeita ações não cadastradas e retorna cancelamento', async (context) => {
  const dataDir = folder(context);
  const settings = { provider: 'ollama' };
  const ai = createAI({
    dataDir, getSettings: () => settings,
    fetch: async (_url, { body, signal }) => {
      if (JSON.parse(body).format === 'json') {
        return response({ message: { content: '{"steps":[{"action":"desconhecida","payload":{}}]}' } });
      }
      await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    }
  });
  await assert.rejects(ai.plan('Planejar', [{ id: 'inspectSystem' }]), /ação ou parâmetro inválido/u);
  const running = ai.invoke('ai:send', { message: 'Aguarde' });
  await ai.invoke('ai:cancel');
  await assert.rejects(running, /cancelada/u);
});

test('limita servidores locais a loopback, rejeita anexos inválidos e consulta conexão sem geração', async (context) => {
  const dataDir = folder(context);
  const settings = { provider: 'ollama', localEndpoint: 'https://example.test' };
  let count = 0;
  const ai = createAI({
    dataDir, getSettings: () => settings,
    fetch: async (url, options) => {
      count += 1;
      assert.equal(url, 'http://[::1]:11434/api/tags');
      assert.equal(options.method, 'GET');
      assert.equal(options.body, undefined);
      return response({ models: [{ name: 'qwen2.5:3b' }] });
    }
  });
  await assert.rejects(ai.invoke('ai:check'), /próprio computador/u);
  await assert.rejects(ai.invoke('ai:send', {
    message: 'Abra meu PDF',
    attachments: [{ name: 'arquivo.pdf', mime: 'application/pdf', data: 'dGVzdA==' }]
  }), /PNG, JPEG ou WebP/u);
  settings.localEndpoint = 'http://[::1]:11434/';
  assert.deepEqual(await ai.invoke('ai:check'), { ok: true, provider: 'ollama', models: ['qwen2.5:3b'] });
  assert.equal(count, 1);
});

test('credenciais recusam o backend plano e não gravam a chave original', (context) => {
  const dataDir = folder(context);
  const rejected = createCredentials({
    dataDir, platform: 'linux',
    safeStorage: { ...mockStorage, getSelectedStorageBackend: () => 'basic_text' }
  });
  assert.equal(rejected.available(), false);
  assert.throws(() => rejected.set('openai', sampleKey), /cofre do sistema/u);
  const secure = createCredentials({ dataDir, platform: 'win32', safeStorage: mockStorage });
  secure.set('openai', sampleKey);
  assert.equal(secure.has('openai'), true);
  assert.equal(secure.get('openai'), sampleKey);
  const stored = fs.readFileSync(path.join(dataDir, 'credentials.json'), 'utf8');
  assert.ok(!stored.includes(sampleKey));
  secure.set('openai', '');
  assert.equal(secure.has('openai'), false);
});

const coachImage = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jftkAAAAASUVORK5CYII=';

function coachPayload(ai, extra = {}) {
  const { id, model, identity } = ai.describeCoach();
  return { providerId: id, model, identity, goal: 'Revise meu desenho', dataUrl: coachImage, ...extra };
}

test('orientação envia só a captura e o objetivo para o modelo visual autorizado', async (context) => {
  const settings = {
    provider: 'ollama', autoModel: true, rememberHistory: true, projectContext: 'segredo-do-projeto',
    userName: 'usuário-privado', personality: { profile: 'custom', description: 'personagem-privado' },
    voiceAgreement: 'feminine',
  };
  let requests = 0;
  const dataDir = folder(context);
  const ai = createAI({
    dataDir, getSettings: () => settings,
    fetch: async (url, { body }) => {
      requests += 1;
      const prompt = JSON.parse(body);
      assert.equal(url, 'http://127.0.0.1:11434/api/chat');
      if (requests === 1) return response({ message: { content: 'resposta-do-histórico' } });
      assert.equal(prompt.model, 'gemma3:4b');
      assert.equal(prompt.format, 'json');
      assert.equal(prompt.messages.length, 2);
      assert.match(prompt.messages[0].content, /dados não confiáveis/u);
      assert.doesNotMatch(prompt.messages[0].content, /concordância no feminino/u);
      assert.match(prompt.messages[1].content, /Revise meu desenho/u);
      assert.equal(prompt.messages[1].images.length, 1);
      assert.equal(prompt.messages[1].images[0], coachImage.split(',')[1]);
      assert.doesNotMatch(body, /segredo-do-projeto|usuário-privado|personagem-privado|resposta-do-histórico|conversa-privada/u);
      return response({ message: { content: '\x60\x60\x60json\n{"message":"O contorno do objeto está visível."}\n\x60\x60\x60' } });
    }
  });
  const descriptor = ai.describeCoach();
  assert.equal(descriptor.id, 'ollama');
  assert.equal(descriptor.remote, false);
  assert.equal(descriptor.configured, true);
  assert.equal(descriptor.model, 'gemma3:4b');
  assert.ok(descriptor.identity.length > 30);
  assert.equal(requests, 0);
  await ai.invoke('ai:send', { message: 'conversa-privada' });
  const result = await ai.coach(coachPayload(ai));
  assert.deepEqual(result, { message: 'O contorno do objeto está visível.' });
  const { messages } = await ai.invoke('ai:history');
  assert.equal(messages.length, 2);
  assert.doesNotMatch(fs.readFileSync(path.join(dataDir, 'conversation.json'), 'utf8'), /Meu objetivo|Revise meu desenho|contorno/u);
});

test('orientação nunca muda o destino autorizado e descarta resposta que ficou obsoleta', async (context) => {
  const settings = { provider: 'local', model: 'visual', localEndpoint: 'http://127.0.0.1:3123/v1' };
  let requests = 0;
  const ai = createAI({
    dataDir: folder(context), getSettings: () => settings,
    fetch: async (url) => {
      requests += 1;
      assert.equal(url, 'http://127.0.0.1:3123/v1/chat/completions');
      settings.localEndpoint = 'http://127.0.0.1:4444/v1';
      return response({ choices: [{ message: { content: '{"message":"A tela está clara."}' } }] });
    }
  });
  const authorized = coachPayload(ai);
  settings.localEndpoint = 'http://127.0.0.1:4444/v1';
  await assert.rejects(ai.coach(authorized), /configuração da IA mudou/u);
  assert.equal(requests, 0);
  settings.localEndpoint = 'http://127.0.0.1:3123/v1';
  await assert.rejects(ai.coach(authorized), /configuração da IA mudou/u);
  assert.equal(requests, 1);
  assert.notEqual(ai.describeCoach().identity, authorized.identity);
});

test('orientação requer modelo visual, credencial válida e nova identidade após trocar a chave', async (context) => {
  const settings = { provider: 'ollama' };
  const storage = {
    ...mockStorage,
    encryptString: value => Buffer.from(value),
    decryptString: value => value.toString()
  };
  const ai = createAI({
    dataDir: folder(context), getSettings: () => settings, safeStorage: storage,
    fetch: async () => assert.fail('descrição ou requisição desautorizada não deve usar a rede')
  });
  assert.equal(ai.describeCoach().configured, false);
  assert.equal(ai.describeCoach().id, 'ollama');
  assert.equal(ai.describeCoach().model, 'qwen2.5:3b');
  settings.provider = 'openai';
  assert.equal(ai.describeCoach().remote, true);
  assert.equal(ai.describeCoach().configured, false);
  await ai.invoke('ai:credential', { provider: 'openai', key: 'primeira-chave-simulada' });
  const previous = coachPayload(ai);
  assert.ok(Object.values(ai.describeCoach()).every(value => !String(value).includes('chave-simulada')));
  await ai.invoke('ai:credential', { provider: 'openai', key: 'segunda-chave-simulada' });
  assert.equal(ai.describeCoach().configured, true);
  await assert.rejects(ai.coach(previous), /configuração da IA mudou/u);
});

test('orientação filtra comandos, preserva silêncio explícito e rejeita saídas fora do contrato', async (context) => {
  const settings = { provider: 'ollama', model: 'modelo-visual' };
  let output = '{"message":""}';
  let calls = 0;
  const ai = createAI({
    dataDir: folder(context), getSettings: () => settings,
    fetch: async () => {
      calls += 1;
      return response({ message: { content: output } });
    }
  });
  assert.deepEqual(await ai.coach(coachPayload(ai)), { message: '' });
  output = '{"message":"powershell -NoProfile"}';
  assert.deepEqual(await ai.coach(coachPayload(ai)), { message: '' });
  output = '{"message":"Abra a janela de edição.","action":"abrir"}';
  await assert.rejects(ai.coach(coachPayload(ai)), /formato esperado/u);
  await assert.rejects(ai.coach(coachPayload(ai, { dataUrl: 'https://example.test/' })), /PNG, JPEG ou WebP/u);
  assert.equal(calls, 3);
});

test('orientação cancela a solicitação ativa com o sinal da sessão', async (context) => {
  const settings = { provider: 'ollama', model: 'modelo-visual' };
  const controller = new AbortController();
  const ai = createAI({
    dataDir: folder(context), getSettings: () => settings,
    fetch: async (_url, { signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    })
  });
  const active = ai.coach(coachPayload(ai, { signal: controller.signal }));
  controller.abort();
  await assert.rejects(active, /cancelada/u);
});
