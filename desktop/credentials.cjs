'use strict';

const fs = require('node:fs');
const path = require('node:path');

function writePrivateJson(filename, value) {
  fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  const temporary = `${filename}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(value), { mode: 0o600 });
    fs.renameSync(temporary, filename);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function readPrivateJson(filename, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filename, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw new Error('Não foi possível ler os dados salvos do assistente.');
  }
}

function createCredentials({ dataDir, safeStorage, platform = process.platform }) {
  const filename = path.join(dataDir, 'credentials.json');

  function available() {
    if (!safeStorage?.isEncryptionAvailable()) return false;
    if (platform !== 'linux') return true;
    const backend = safeStorage.getSelectedStorageBackend?.();
    return Boolean(backend && !['unknown', 'basic_text'].includes(backend));
  }

  function read() {
    const values = readPrivateJson(filename, {});
    if (!values || typeof values !== 'object' || Array.isArray(values)) {
      throw new Error('O armazenamento de credenciais está inválido.');
    }
    return values;
  }

  function ensureAvailable() {
    if (!available()) {
      throw new Error('O cofre do sistema está indisponível. Ative o armazenamento seguro do sistema ou use o Ollama ou um modelo local.');
    }
  }

  return {
    available,
    has(provider) {
      return Object.hasOwn(read(), provider);
    },
    get(provider) {
      const values = read();
      if (!Object.hasOwn(values, provider)) return '';
      ensureAvailable();
      try {
        return safeStorage.decryptString(Buffer.from(values[provider], 'base64'));
      } catch {
        throw new Error('O cofre do sistema não conseguiu abrir a credencial. Salve a chave novamente.');
      }
    },
    set(provider, key) {
      if (typeof key !== 'string' || key.length > 4096 || /[\x00-\x1f\x7f]/u.test(key)) {
        throw new Error('A chave de API está inválida.');
      }
      const values = read();
      if (key.trim()) {
        ensureAvailable();
        Object.defineProperty(values, provider, {
          value: safeStorage.encryptString(key.trim()).toString('base64'),
          enumerable: true,
          configurable: true
        });
      } else {
        delete values[provider];
      }
      writePrivateJson(filename, values);
    }
  };
}

module.exports = { createCredentials, readPrivateJson, writePrivateJson };
