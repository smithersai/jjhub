import { mock } from "bun:test";

type Handler = (...args: unknown[]) => unknown;

export class Uri {
  constructor(
    readonly scheme: string,
    readonly path: string,
  ) {}
  static file(path: string) {
    return new Uri("file", path);
  }
  static from(parts: { scheme: string; path: string }) {
    return new Uri(parts.scheme, parts.path);
  }
  /** Like VS Code, treats `#` and `?` as delimiters. */
  static parse(value: string) {
    const url = new URL(value);
    return new Uri(url.protocol.slice(0, -1), decodeURIComponent(url.pathname));
  }
  get fsPath() {
    return this.path;
  }
}

function createScm() {
  const group = { resourceStates: [] as { resourceUri: Uri }[] };
  return {
    inputBox: { value: "", placeholder: "" },
    group,
    createResourceGroup: () => group,
    quickDiffProvider: { provideOriginalResource: (_uri: Uri): Uri | undefined => undefined },
    dispose() {},
  };
}

export const state = {
  config: {} as Record<string, unknown>,
  workspaceFolders: [] as { name: string; uri: Uri }[],
  terminals: [] as unknown[],
  commands: new Map<string, Handler>(),
  views: new Map<string, unknown>(),
  panels: [] as { webview: { html: string }; dispose(): void }[],
  executed: [] as unknown[][],
  saveListeners: [] as Handler[],
  scm: createScm(),
  onWarning: (() => undefined) as Handler,
  onQuickPick: (() => undefined) as (items: unknown[]) => unknown,
};

export function resetStub() {
  state.config = {};
  state.workspaceFolders = [];
  state.terminals.length = 0;
  state.commands.clear();
  state.views.clear();
  state.panels.length = 0;
  state.executed.length = 0;
  state.saveListeners.length = 0;
  state.scm = createScm();
  state.onWarning = () => undefined;
  state.onQuickPick = () => undefined;
}

const disposable = () => ({ dispose() {} });

mock.module("vscode", () => ({
  Uri,
  EventEmitter: class {
    private listeners: Handler[] = [];
    event = (listener: Handler) => {
      this.listeners.push(listener);
      return disposable();
    };
    fire(value: unknown) {
      for (const listener of this.listeners) listener(value);
    }
    dispose() {
      this.listeners = [];
    }
  },
  TreeItem: class {
    constructor(
      public label: string,
      public collapsibleState: number,
    ) {}
  },
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  StatusBarAlignment: { Left: 1, Right: 2 },
  ViewColumn: { One: 1 },
  ThemeColor: class {},
  ThemeIcon: class {},
  MarkdownString: class {},
  RelativePattern: class {},
  commands: {
    registerCommand(id: string, handler: Handler) {
      state.commands.set(id, handler);
      return disposable();
    },
    executeCommand: async (...args: unknown[]) => {
      state.executed.push(args);
    },
  },
  env: { openExternal() {} },
  scm: {
    createSourceControl() {
      state.scm = createScm();
      return state.scm;
    },
  },
  window: {
    createTerminal(options: unknown) {
      state.terminals.push(options);
      return {};
    },
    createStatusBarItem: () => ({ show() {}, dispose() {} }),
    createWebviewPanel() {
      const panel = {
        webview: { html: "" },
        onDispose: (() => {}) as Handler,
        onDidDispose(listener: Handler) {
          panel.onDispose = listener;
          return disposable();
        },
        reveal() {},
        dispose: () => panel.onDispose(),
      };
      state.panels.push(panel);
      return panel;
    },
    registerTreeDataProvider(id: string, provider: unknown) {
      state.views.set(id, provider);
      return disposable();
    },
    showErrorMessage() {},
    showInformationMessage() {},
    showQuickPick: async (items: unknown[]) => state.onQuickPick(items),
    showWarningMessage: (...args: unknown[]) => state.onWarning(...args),
  },
  workspace: {
    get workspaceFolders() {
      return state.workspaceFolders;
    },
    getConfiguration: () => ({
      get: (key: string, fallback?: unknown) => state.config[key] ?? fallback,
    }),
    /** Like VS Code, prefixes the folder name in multi-root workspaces. */
    asRelativePath(uri: Uri) {
      const folder = state.workspaceFolders.find((f) =>
        uri.fsPath.startsWith(`${f.uri.fsPath}/`),
      );
      if (!folder) return uri.fsPath;
      const relative = uri.fsPath.slice(folder.uri.fsPath.length + 1);
      return state.workspaceFolders.length > 1
        ? `${folder.name}/${relative}`
        : relative;
    },
    createFileSystemWatcher: () => ({
      onDidChange() {},
      onDidCreate() {},
      onDidDelete() {},
      dispose() {},
    }),
    onDidChangeConfiguration: disposable,
    onDidChangeWorkspaceFolders: disposable,
    onDidSaveTextDocument(listener: Handler) {
      state.saveListeners.push(listener);
      return disposable();
    },
    registerTextDocumentContentProvider: disposable,
  },
}));
