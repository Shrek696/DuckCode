import { createJavaScriptRegexEngine } from '@shikijs/engine-javascript';
import {
  INITIAL,
  Registry,
  type IGrammar,
  type IOnigLib,
  type IRawGrammar,
  type StateStack,
} from '@shikijs/vscode-textmate';
import * as monaco from 'monaco-editor/editor/editor.api.js';
import type { Theme } from '../design/themes';
import { LANGUAGES, type Language } from './languages';
import { MARKER_THEME, resolveColorMap } from './syntax-theme';

/** Longer lines, usually minified code, stay uncoloured so typing stays fast. */
const MAX_LINE = 20_000;
const LINE_BUDGET_MS = 400;

type RawLanguage = IRawGrammar & { scopeName: string; injectTo?: string[] };

const grammars = new Map<string, RawLanguage>();
const engine = createJavaScriptRegexEngine({ forgiving: true });

/**
 * One registry for each language. A registry never asks twice for a grammar that
 * was missing, and Markdown refers to dozens of them: with a shared one, the
 * languages opened after a README would stay without colours.
 */
function createRegistry(): Registry {
  return new Registry({
    onigLib: {
      createOnigScanner: (patterns: string[]) => engine.createScanner(patterns),
      createOnigString: (text: string) => engine.createString(text),
    } as unknown as IOnigLib,
    theme: MARKER_THEME,
    loadGrammar: (scope) => grammars.get(scope) ?? null,
    getInjections: (scope) => {
      const found: string[] = [];
      for (const grammar of grammars.values()) {
        if (grammar.injectTo?.some((target) => scope === target || scope.startsWith(`${target}.`))) {
          found.push(grammar.scopeName);
        }
      }
      return found;
    },
  });
}

/** The theme decides the table, so it is the same in every registry. */
const colorMarkers = createRegistry().getColorMap();

/** Which language a piece of an embedding document is written in. */
const EMBEDDED: Record<string, string> = {
  'source.css': 'css',
  'source.js': 'javascript',
  'source.ts': 'typescript',
  'source.tsx': 'typescriptreact',
  'source.json': 'json',
  'source.python': 'python',
  'source.sql': 'sql',
  'source.shell': 'shell',
  'source.php': 'php',
  'text.html.basic': 'html',
  'text.html': 'html',
  'text.xml': 'xml',
  'source.yaml': 'yaml',
};

class LineState implements monaco.languages.IState {
  readonly stack: StateStack;

  constructor(stack: StateStack) {
    this.stack = stack;
  }

  clone(): LineState {
    return this;
  }

  equals(other: monaco.languages.IState): boolean {
    return other instanceof LineState && (other === this || this.stack.equals(other.stack));
  }
}

function createProvider(grammar: IGrammar, languageId: number): monaco.languages.EncodedTokensProvider {
  return {
    getInitialState: () => new LineState(INITIAL),
    tokenizeEncoded(line, state) {
      const { stack } = state as LineState;
      // Foreground 1 is the default colour. See the layout in Monaco's docs.
      if (line.length > MAX_LINE) {
        return { tokens: new Uint32Array([0, languageId | (1 << 15)]), endState: state };
      }
      const result = grammar.tokenizeLine2(line, stack, LINE_BUDGET_MS);
      return { tokens: result.tokens, endState: result.stoppedEarly ? state : new LineState(result.ruleStack) };
    },
  };
}

async function loadProvider(language: Language): Promise<monaco.languages.EncodedTokensProvider | null> {
  if (!language.grammar || !language.scope) return null;
  const { default: loaded } = await language.grammar();
  for (const grammar of loaded as RawLanguage[]) grammars.set(grammar.scopeName, grammar);
  const own = monaco.languages.getEncodedLanguageId(language.id);
  const embeddedLanguages: Record<string, number> = {};
  for (const [scope, id] of Object.entries(EMBEDDED)) {
    if (scope !== language.scope) embeddedLanguages[scope] = monaco.languages.getEncodedLanguageId(id);
  }
  const grammar = createRegistry().loadGrammarWithConfiguration(language.scope, own, {
    embeddedLanguages,
    tokenTypes: {},
    balancedBracketSelectors: ['*'],
    unbalancedBracketSelectors: ['string', 'comment'],
  });
  return grammar ? createProvider(grammar, own) : null;
}

/** Tells Monaco about every language. Grammars load when a file needs them. */
export function registerLanguages(): void {
  for (const language of LANGUAGES) {
    monaco.languages.register({ id: language.id, extensions: language.extensions, aliases: [language.name] });
    if (language.grammar) {
      monaco.languages.registerTokensProviderFactory(language.id, {
        create: () => loadProvider(language) as Promise<monaco.languages.EncodedTokensProvider>,
      });
    }
    if (language.behaviour) {
      const { behaviour } = language;
      monaco.languages.onLanguageEncountered(language.id, () => {
        void behaviour().then(({ conf }) =>
          monaco.languages.setLanguageConfiguration(language.id, conf as monaco.languages.LanguageConfiguration),
        );
      });
    }
  }
}

export function applySyntaxColors(theme: Theme): void {
  monaco.languages.setColorMap(resolveColorMap(colorMarkers, theme));
}
