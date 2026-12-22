import { parse, type Node } from 'acorn';
import type { Edit } from './edits';
import { findLocationUses } from './scope';
import { RUNTIME } from './site';

/**
 * Prepares a script for the preview. Three things can't be had without
 * touching the code:
 *  - `location` belongs to the frame, not to the page, and can't be replaced;
 *  - imports have to lead to addresses the sandbox can load;
 *  - an endless loop can only be interrupted from the inside.
 *
 * What the changed code refers to is provided by the page's runtime, see
 * src/sandbox/preview/page/.
 */

export interface ScriptOptions {
  /** `handler` is the code of an attribute such as onclick. */
  kind: 'module' | 'classic' | 'handler';
  loopGuard: boolean;
  /** Where the script says it is, for `import.meta.url` and relative imports. */
  url: string;
  /** Names a line of this script in messages, for example "script.js, line 3". */
  describeLine: (line: number) => string;
}

export interface ImportUse {
  specifier: string;
  /** The specifier with its quotes. */
  start: number;
  end: number;
  /** End of the statement, for the `with { type: 'json' }` part. */
  statementEnd: number;
  /** `import()` is resolved while the page runs. It is listed to prepare its target. */
  dynamic: boolean;
}

export interface ScriptAnalysis {
  edits: Edit[];
  imports: ImportUse[];
  /** An `import()` whose target can't be told from the code. */
  hasOpenImport: boolean;
  /** Scripts named in strings, which the code may load later on. */
  mentions: string[];
}

export type AnyNode = Node & Record<string, unknown>;

const LOOPS = new Set(['WhileStatement', 'DoWhileStatement', 'ForStatement', 'ForInStatement', 'ForOfStatement']);
const SCRIPT_NAME = /^[^\s:]*\.(?:m?js|jsx|mts|tsx?)$/i;

/** Null when the code can't be parsed. The browser gets to explain why. */
export function analyzeScript(source: string, options: ScriptOptions): ScriptAnalysis | null {
  let program: AnyNode;
  try {
    program = parse(source, {
      ecmaVersion: 'latest',
      sourceType: options.kind === 'module' ? 'module' : 'script',
      allowReturnOutsideFunction: options.kind === 'handler',
      allowHashBang: true,
    }) as unknown as AnyNode;
  } catch {
    return null;
  }

  const analysis: ScriptAnalysis = { edits: [], imports: [], hasOpenImport: false, mentions: [] };
  const lineOf = lineCounter(source);
  const importer = JSON.stringify(options.url);

  const visit = (node: AnyNode, labelled: AnyNode | null): void => {
    if (LOOPS.has(node.type) && options.loopGuard) {
      guardLoop(analysis.edits, source, node, labelled ?? node, options.describeLine(lineOf(node.start)));
    }
    switch (node.type) {
      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
      case 'ExportNamedDeclaration': {
        const from = node.source as AnyNode | null;
        if (from) {
          const { start, end } = from;
          analysis.imports.push({ specifier: String(from.value), start, end, statementEnd: node.end, dynamic: false });
        }
        break;
      }
      case 'ImportExpression': {
        const target = node.source as AnyNode;
        analysis.edits.push({ start: node.start, end: node.start + 6, text: `${RUNTIME}.importFrom(${importer})` });
        const specifier = constantString(target);
        if (specifier === null) analysis.hasOpenImport = true;
        else analysis.imports.push({ specifier, start: target.start, end: target.end, statementEnd: node.end, dynamic: true });
        break;
      }
      case 'MemberExpression':
        if ((node.object as AnyNode).type === 'MetaProperty' && !node.computed) {
          const name = (node.property as AnyNode).name;
          if (name === 'url') analysis.edits.push({ start: node.start, end: node.end, text: importer });
          if (name === 'resolve') {
            analysis.edits.push({ start: node.start, end: node.end, text: `${RUNTIME}.resolveFrom(${importer})` });
          }
        }
        break;
      case 'Literal':
        if (typeof node.value === 'string' && SCRIPT_NAME.test(node.value)) analysis.mentions.push(node.value);
        break;
    }
    const inner = node.type === 'LabeledStatement' ? (labelled ?? node) : null;
    forEachChild(node, (child) => visit(child, inner));
  };
  visit(program, null);
  if (/\blocation\b/.test(source)) {
    for (const { start, end, name } of findLocationUses(program, options.kind)) {
      analysis.edits.push({ start, end, text: `${name}${RUNTIME}.location` });
    }
  }
  return analysis;
}

/**
 * Counts the rounds of a loop and asks the runtime now and then whether it has
 * been going on for too long. The counter is a local variable, which engines
 * keep in a register: ordinary loops don't get noticeably slower.
 */
function guardLoop(edits: Edit[], source: string, loop: AnyNode, outermost: AnyNode, where: string): void {
  const check = `if(++$dc1>$dc2)$dc2=${RUNTIME}.tick($dc1,${JSON.stringify(where)});`;
  const body = loop.body as AnyNode;
  edits.push({ start: outermost.start, end: outermost.start, text: `{let $dc1=0,$dc2=${RUNTIME}.pace;` });
  if (body.type === 'BlockStatement') {
    edits.push({ start: body.start + 1, end: body.start + 1, text: check });
  } else {
    edits.push({ start: body.start, end: body.start, text: `{${check}` });
    edits.push({ start: body.end, end: body.end, text: '}' });
  }
  // Without its semicolon, `do … while (x)` would run into the bracket.
  const open = loop.type === 'DoWhileStatement' && source[loop.end - 1] !== ';';
  edits.push({ start: outermost.end, end: outermost.end, text: open ? ';}' : '}' });
}

function constantString(node: AnyNode): string | null {
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  const quasis = node.quasis as AnyNode[] | undefined;
  if (node.type === 'TemplateLiteral' && quasis?.length === 1) {
    return (quasis[0]!.value as { cooked: string | null }).cooked;
  }
  return null;
}

export function forEachChild(node: AnyNode, visit: (child: AnyNode, key: string) => void): void {
  for (const key in node) {
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) visit(item, key);
    } else if (isNode(value)) {
      visit(value, key);
    }
  }
}

function isNode(value: unknown): value is AnyNode {
  return typeof value === 'object' && value !== null && typeof (value as AnyNode).type === 'string';
}

function lineCounter(source: string): (offset: number) => number {
  let line = 1;
  let position = 0;
  return (offset) => {
    if (offset < position) {
      line = 1;
      position = 0;
    }
    for (let at = source.indexOf('\n', position); at >= 0 && at < offset; at = source.indexOf('\n', at + 1)) {
      line++;
      position = at + 1;
    }
    return line;
  };
}
