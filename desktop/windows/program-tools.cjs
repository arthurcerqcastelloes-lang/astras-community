const SETTINGS = Object.freeze({
  'installed-apps': 'ms-settings:appsfeatures',
  'windows-update': 'ms-settings:windowsupdate',
  'default-apps': 'ms-settings:defaultapps',
  'about': 'ms-settings:about',
  'store': 'ms-windows-store://home',
});
const INSPECTABLE = new Set(['explorer', 'notepad', 'calc', 'calculatorapp', 'mspaint']);
const PROTECTED = new Set([
  'applicationframehost', 'consent', 'csrss', 'dwm', 'fontdrvhost', 'lockapp', 'lsass', 'runtimebroker',
  'searchhost', 'searchui', 'services', 'shellexperiencehost', 'smss', 'startmenuexperiencehost',
  'svchost', 'systemsettings', 'taskmgr', 'textinputhost', 'userinit', 'wininit', 'winlogon',
]);
const ROLES = {
  Button: 'Botão', CheckBox: 'Caixa de seleção', ComboBox: 'Caixa de combinação',
  DataGrid: 'Grade', Document: 'Documento', Edit: 'Campo de edição', Group: 'Grupo',
  List: 'Lista', Menu: 'Menu', MenuBar: 'Barra de menus', MenuItem: 'Item de menu',
  Pane: 'Painel', ProgressBar: 'Barra de progresso', RadioButton: 'Botão de opção',
  ScrollBar: 'Barra de rolagem', Separator: 'Separador', Slider: 'Controle deslizante',
  Spinner: 'Controle numérico', SplitButton: 'Botão dividido', StatusBar: 'Barra de status',
  Tab: 'Abas', TabItem: 'Aba', ToolBar: 'Barra de ferramentas', Tree: 'Árvore',
  Window: 'Janela',
};

function explorerWindow(window) {
  return ['CabinetWClass', 'ExploreWClass'].includes(window.className);
}

function inspectable(window) {
  const app = window.app?.toLowerCase();
  return INSPECTABLE.has(app) && (app !== 'explorer' || explorerWindow(window));
}

function describeWindow(id, window) {
  const app = window.app?.toLowerCase();
  return {
    id, title: window.title, app: window.app,
    status: window.hung ? 'notResponding' : window.status,
    canInspect: inspectable(window) && !window.hung,
    canClose: Boolean(app) && !PROTECTED.has(app) && (app !== 'explorer' || explorerWindow(window)),
  };
}

function nativeIdentity(window) {
  const { handle, pid, thread, started, className, title } = window;
  return { handle, pid, thread, started, className, title };
}

function createProgramTools({ supported, shell, listWindows, resolveWindow, native, launchExplorer, appPid = process.pid }) {
  function requireWindows() {
    if (!supported) throw new Error('As ferramentas de programas estão disponíveis no Windows.');
  }

  function describe(id) {
    requireWindows();
    return describeWindow(id, resolveWindow(id));
  }

  async function list() {
    if (!supported) return { supported: false, programs: [] };
    const result = await listWindows();
    const programs = result.windows.map(({ id }) => describe(id));
    return { supported: true, programs };
  }

  async function selected(id, capability, action) {
    const description = describe(id);
    if (!description[capability]) throw new Error('O Windows não permite esta ação para a janela selecionada.');
    const window = resolveWindow(id);
    const result = await native(action, { ...nativeIdentity(window), ownerPid: appPid });
    if (result?.error === 'unavailable') throw new Error('A janela mudou ou foi fechada. Atualize a lista.');
    if (result?.error === 'ineligible') throw new Error('A janela não é compatível com esta operação.');
    if (!result?.ok) throw new Error('O Windows recusou a operação para esta janela.');
    return { description, result };
  }

  async function invoke(action, payload = {}) {
    if (action === 'programs:list') return list();
    requireWindows();
    switch (action) {
      case 'programs:close':
        await selected(payload.id, 'canClose', 'programs-close');
        return { ok: true, id: payload.id };
      case 'programs:settings': {
        const { section } = payload;
        if (section === 'file-explorer') await launchExplorer();
        else if (Object.hasOwn(SETTINGS, section)) await shell.openExternal(SETTINGS[section]);
        else throw new Error('Selecione uma página de configuração conhecida do Windows.');
        return { ok: true, section };
      }
      case 'programs:inspect': {
        const { description, result } = await selected(payload.id, 'canInspect', 'programs-inspect');
        const items = Array.isArray(result.structure) ? result.structure : [];
        const structure = items.slice(0, 100).filter(item => item && Object.hasOwn(ROLES, item.role) &&
          Number.isInteger(item.depth) && item.depth >= 0 && item.depth <= 5)
          .map(item => ({ role: ROLES[item.role], depth: item.depth }));
        return { id: payload.id, title: description.app, app: description.app, structure,
          truncated: result.truncated === true || items.length > 100 };
      }
      default:
        throw new Error('Operação de programa desconhecida.');
    }
  }
  return { invoke, describe };
}

module.exports = { createProgramTools };
