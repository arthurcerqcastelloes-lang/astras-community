const appAliases = {
  calculadora: 'calculator', explorador: 'explorer', 'explorador de arquivos': 'explorer',
  'bloco de notas': 'notepad', 'gerenciador de tarefas': 'taskmanager', 'configuracoes do windows': 'settings',
  'visual studio code': 'vscode', 'vs code': 'vscode', 'visualizador de eventos': 'eventviewer',
};
const folders = {
  documentos: ['documents', 'Documentos'], downloads: ['downloads', 'Downloads'],
  'area de trabalho': ['desktop', 'Área de Trabalho'],
};
const arrangement = {
  cascata: 'cascade', 'lado a lado': 'vertical', empilhadas: 'horizontal',
};

function normalize(text) {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR')
    .replace(/[«»“”"]/g, '').replace(/^[\s.,!?;:]+|[\s.,!?;:]+$/g, '').replace(/\s+/g, ' ');
}

function stripArticle(text) {
  return text.replace(/^(?:o |a |os |as |do |da |dos |das |de )/, '').trim();
}

function matching(items, label, field, partial = false) {
  const exact = items.filter(item => normalize(String(item[field] ?? '')) === label);
  if (exact.length || !partial || label.length < 3) return exact;
  return items.filter(item => normalize(String(item[field] ?? '')).includes(label));
}

function oneMatch(matches, hint, identical) {
  if (matches.length === 1) return matches[0];
  if (identical && matches.length > 1 && matches[0][identical]
      && matches.every(item => item[identical] === matches[0][identical])) return matches[0];
  if (!matches.length) return null;
  throw new Error('Encontrei mais de um item com esse nome. Escolha em Área de trabalho → ' + hint + '.');
}

function createCommands({ invoke, openFolder, downloadPython }) {
  const success = text => ({ handled: true, ok: true, text });

  async function openTarget(phrase) {
    let label = stripArticle(phrase.replace(/^(?:o |a |meu |minha )/, ''));
    const shortcutOnly = /^(?:(?:meu |minha )?atalho)\b/.test(label);
    const gameOnly = /^jogo\b/.test(label);
    if (shortcutOnly) label = stripArticle(label.replace(/^(?:meu |minha )?atalho\s*/, ''));
    if (gameOnly) label = stripArticle(label.replace(/^jogo\s*/, ''));
    if ((!label || label.length > 150)) throw new Error('Informe o nome do aplicativo, atalho ou jogo.');

    if (!shortcutOnly && !gameOnly) {
      if (Object.hasOwn(folders, label)) {
        const [folder, name] = folders[label];
        await openFolder(folder);
        return success('Abri ' + name + '.');
      }
      const { apps } = await invoke('apps:list', {});
      const alias = Object.hasOwn(appAliases, label) ? appAliases[label] : label;
      const app = apps.find(item => normalize(item.id) === alias)
        ?? oneMatch(matching(apps, label, 'name'), 'Aplicativos');
      if (app) {
        await invoke('apps:open', { id: app.id });
        return success('Abri ' + app.name + '.');
      }
    }
    if (!gameOnly) {
      const { supported, shortcuts } = await invoke('shortcuts:list', {});
      if (shortcutOnly && supported === false) throw new Error('A leitura de atalhos está disponível no Windows.');
      const shortcut = oneMatch(matching(shortcuts, label, 'name'), 'Atalhos do Windows', 'target');
      if (shortcut) {
        await invoke('shortcuts:open', { id: shortcut.id });
        return success('Abri o atalho ' + shortcut.name + '.');
      }
      if (shortcutOnly) throw new Error('Não encontrei esse atalho. Confira o nome em Área de trabalho → Atalhos do Windows.');
    }
    const { games } = await invoke('games:list', {});
    const game = oneMatch(matching(games, label, 'name'), 'Central gamer');
    if (game) {
      await invoke('games:launch', { id: game.id });
      return success('Abri ' + game.name + '.');
    }
    throw new Error('Não encontrei esse aplicativo, atalho ou jogo. Use o nome que aparece em Área de trabalho ou na Central gamer.');
  }

  async function windowControl(verb, phrase) {
    const operations = { foque: 'focus', focalize: 'focus', ative: 'focus', minimize: 'minimize',
      maximize: 'maximize', restaure: 'restore' };
    const { supported, windows } = await invoke('windows:list', {});
    if (!supported) throw new Error('O controle de janelas está disponível no Windows.');
    const label = stripArticle(phrase);
    const candidates = matching(windows, label, 'title', true);
    const window = oneMatch(candidates.length ? candidates : matching(windows, label, 'app', true), 'Janelas abertas');
    if (!window) throw new Error('Não encontrei essa janela aberta. Confira o nome em Área de trabalho → Janelas abertas.');
    const result = await invoke('windows:control', { id: window.id, operation: operations[verb] });
    return success(result?.text || 'Comando aplicado à janela ' + window.title + '.');
  }

  async function level() {
    const { value, muted } = await invoke('audio:get', {});
    return success(muted ? 'O áudio está no mudo. O nível é ' + value + '%.' : 'O volume está em ' + value + '%.');
  }

  return async function run(text) {
    if (typeof text !== 'string' || text.length > 250 || /[\r\n]/.test(text)) return { handled: false };
    const request = normalize(text)
      .replace(/^(?:oi|ola|bom dia|boa tarde|boa noite)[ ,!:]+/, '')
      .replace(/^(?:astras|a\.s\.t\.r\.a\.s\.?)[ ,!:]+/, '')
      .replace(/^(?:por favor[ ,]+)?(?:(?:voce )?(?:pode|consegue) )?/, '')
      .replace(/,? por favor$/, '');
    if (!request) return { handled: false };
    try {
      const python = /^(baixe|baixa|baixar|faca o download de|instale|instala|instalar|baix(?:e|a|ar) e instal(?:e|a|ar)) (?:o )?python(?: 3(?:\.14(?:\.11)?)?)?(?: (?:no|para o|pro) (?:meu )?(?:pc|computador|windows))?(?: (?:pra|para) mim)?$/.exec(request);
      if (python) return success(await downloadPython(python[1].includes('instal')));
      const open = /^(?:abra|abrir|inicie|iniciar) (.+)$/.exec(request);
      if (open) return await openTarget(open[1]);
      const window = /^(foque|focalize|ative|minimize|maximize|restaure) (?:a )?janela (.+)$/.exec(request);
      if (window) return await windowControl(window[1], window[2]);
      const layout = /^organize (?:as )?janelas (?:em )?(cascata|lado a lado|empilhadas)$/.exec(request);
      if (layout || /^mostre (?:a )?area de trabalho$/.test(request)) {
        await invoke('windows:arrange', { mode: layout ? arrangement[layout[1]] : 'showDesktop' });
        return success(layout ? 'Organizei as janelas.' : 'Mostrei a área de trabalho.');
      }
      if (/^(?:(?:qual (?:e )?|mostre |leia )(?:o )?)?volume$/.test(request)) return await level();
      const set = /^(?:(?:ajuste|coloque|defina|mude) (?:o )?)?volume (?:para |em |a )?(-?\d+)\s*(?:%|por cento)?$/.exec(request);
      if (set) {
        const value = Number(set[1]);
        if (value < 0 || value > 100) throw new Error('Escolha um volume entre 0 e 100.');
        await invoke('audio:set', { value });
        return await level();
      }
      const relative = /^(aumente|abaixe|diminua) (?:o )?volume$/.exec(request);
      if (relative) {
        await invoke('audio:key', { key: relative[1] === 'aumente' ? 'up' : 'down' });
        return await level();
      }
      const mute = /^(silencie|ative o mudo|tire do mudo|desative o mudo)(?:(?: o)? (?:audio|volume))?$/.exec(request);
      if (mute) {
        const desired = ['silencie', 'ative o mudo'].includes(mute[1]);
        const { muted } = await invoke('audio:get', {});
        if (muted !== desired) await invoke('audio:key', { key: 'mute' });
        return success(desired ? 'Áudio silenciado.' : 'Áudio reativado.');
      }
      return { handled: false };
    } catch (err) {
      return { handled: true, ok: false, text: err.message || 'Não consegui executar esse comando.' };
    }
  };
}

module.exports = { createCommands };
