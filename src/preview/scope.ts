import type { AnyNode } from './script';
import { forEachChild } from './script';

/**
 * Finds the places where a script means the page's `location`, and leaves
 * variables alone that only share its name.
 */
export interface LocationUse {
  start: number;
  end: number;
  /** "location:" where a shorthand property needs its name spelled out. */
  name: string;
}

const WINDOW_NAMES = new Set(['window', 'self', 'globalThis', 'top', 'parent', 'frames']);
const WATCHED = new Set(['location', 'document', ...WINDOW_NAMES]);

interface Scope {
  names: Set<string>;
  outer: Scope | null;
}

const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

/** Where nodes keep the names they declare. */
const BINDINGS: Record<string, string[]> = {
  VariableDeclarator: ['id'],
  FunctionDeclaration: ['id', 'params'],
  FunctionExpression: ['id', 'params'],
  ArrowFunctionExpression: ['params'],
  ClassDeclaration: ['id'],
  ClassExpression: ['id'],
  CatchClause: ['param'],
};

export function findLocationUses(program: AnyNode, kind: 'module' | 'classic' | 'handler'): LocationUse[] {
  const uses: LocationUse[] = [];

  const isFree = (name: string, scope: Scope | null): boolean => {
    for (let current = scope; current; current = current.outer) if (current.names.has(name)) return false;
    return true;
  };
  const nameOf = (node: AnyNode): string | null => {
    const property = node.property as AnyNode;
    if (!node.computed) return property.type === 'Identifier' ? String(property.name) : null;
    return property.type === 'Literal' ? String(property.value) : null;
  };
  const isWindow = (node: AnyNode, scope: Scope): boolean =>
    node.type === 'Identifier'
      ? WINDOW_NAMES.has(String(node.name)) && isFree(String(node.name), scope)
      : node.type === 'MemberExpression' && WINDOW_NAMES.has(nameOf(node) ?? '') && isWindow(node.object as AnyNode, scope);
  const isDocument = (node: AnyNode, scope: Scope): boolean =>
    node.type === 'Identifier'
      ? node.name === 'document' && isFree('document', scope)
      : node.type === 'MemberExpression' && nameOf(node) === 'document' && isWindow(node.object as AnyNode, scope);

  const visit = (node: AnyNode, scope: Scope): void => {
    switch (node.type) {
      case 'Identifier':
        if (node.name === 'location' && isFree('location', scope)) uses.push({ start: node.start, end: node.end, name: '' });
        return;
      case 'MemberExpression': {
        const object = node.object as AnyNode;
        if (nameOf(node) === 'location' && (isWindow(object, scope) || isDocument(object, scope))) {
          uses.push({ start: node.start, end: node.end, name: '' });
          return;
        }
        visit(object, scope);
        if (node.computed) visit(node.property as AnyNode, scope);
        return;
      }
      case 'Property': {
        const value = node.value as AnyNode;
        if (node.shorthand && value.type === 'Identifier') {
          if (value.name === 'location' && isFree('location', scope)) {
            uses.push({ start: value.start, end: value.end, name: 'location:' });
          }
          return;
        }
        if (node.computed) visit(node.key as AnyNode, scope);
        visit(value, scope);
        return;
      }
      case 'MethodDefinition':
      case 'PropertyDefinition':
        if (node.computed) visit(node.key as AnyNode, scope);
        if (node.value) visit(node.value as AnyNode, scope);
        return;
      case 'LabeledStatement':
        visit(node.body as AnyNode, scope);
        return;
      case 'BreakStatement':
      case 'ContinueStatement':
      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
      case 'MetaProperty':
        return;
      case 'ExportNamedDeclaration':
        if (node.declaration) visit(node.declaration as AnyNode, scope);
        return;
    }
    const inner = scopeOf(node, scope);
    forEachChild(node, (child, key) => {
      if (BINDINGS[node.type]?.includes(key)) visitPattern(child, inner);
      else visit(child, inner);
    });
  };

  /** Names being declared are not uses, but the default values next to them can contain some. */
  const visitPattern = (pattern: AnyNode, scope: Scope): void => {
    if (pattern.type === 'Identifier') return;
    if (pattern.type === 'AssignmentPattern') {
      visitPattern(pattern.left as AnyNode, scope);
      visit(pattern.right as AnyNode, scope);
    } else if (pattern.type === 'Property') {
      if (pattern.computed) visit(pattern.key as AnyNode, scope);
      visitPattern(pattern.value as AnyNode, scope);
    } else {
      forEachChild(pattern, (child) => visitPattern(child, scope));
    }
  };

  // The names a classic script declares at the top are the page's own globals.
  const top: Scope = { names: kind === 'classic' ? new Set() : declaredIn(program.body as AnyNode[], true), outer: null };
  for (const statement of program.body as AnyNode[]) visit(statement, top);
  return uses;
}

function scopeOf(node: AnyNode, outer: Scope): Scope {
  const names = new Set<string>();
  if (FUNCTIONS.has(node.type)) {
    for (const param of node.params as AnyNode[]) declare(param, names);
    if (node.type === 'FunctionExpression' && node.id) declare(node.id as AnyNode, names);
    const body = node.body as AnyNode;
    if (body.type === 'BlockStatement') for (const name of declaredIn(body.body as AnyNode[], true)) names.add(name);
  } else if (node.type === 'BlockStatement' || node.type === 'StaticBlock') {
    for (const name of declaredIn(node.body as AnyNode[], node.type === 'StaticBlock')) names.add(name);
  } else if (node.type === 'SwitchStatement') {
    const statements = (node.cases as AnyNode[]).flatMap((part) => part.consequent as AnyNode[]);
    for (const name of declaredIn(statements, false)) names.add(name);
  } else if (node.type === 'CatchClause') {
    if (node.param) declare(node.param as AnyNode, names);
  } else if (node.type === 'ForStatement' || node.type === 'ForInStatement' || node.type === 'ForOfStatement') {
    const head = (node.init ?? node.left) as AnyNode | null;
    if (head?.type === 'VariableDeclaration') for (const name of declaredIn([head], false)) names.add(name);
  } else if (node.type === 'ClassExpression' && node.id) {
    declare(node.id as AnyNode, names);
  }
  return names.size === 0 ? outer : { names, outer };
}

/** The watched names these statements declare. `var` counts for the whole function. */
function declaredIn(statements: AnyNode[], isFunction: boolean): Set<string> {
  const names = new Set<string>();
  for (const statement of statements) {
    const node = (statement.type.startsWith('Export') && (statement.declaration as AnyNode | null)) || statement;
    if (node.type === 'VariableDeclaration') {
      for (const declarator of node.declarations as AnyNode[]) declare(declarator.id as AnyNode, names);
    } else if ((node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') && node.id) {
      declare(node.id as AnyNode, names);
    } else if (node.type === 'ImportDeclaration') {
      for (const specifier of node.specifiers as AnyNode[]) declare(specifier.local as AnyNode, names);
    }
    if (isFunction) collectVars(node, names);
  }
  return names;
}

function collectVars(node: AnyNode, names: Set<string>): void {
  if (FUNCTIONS.has(node.type) || node.type.startsWith('Class')) return;
  if (node.type === 'VariableDeclaration' && node.kind === 'var') {
    for (const declarator of node.declarations as AnyNode[]) declare(declarator.id as AnyNode, names);
  }
  // Declarations sit in statements. There is no need to look into expressions.
  forEachChild(node, (child) => {
    if (/Statement$|^VariableDeclaration$|^SwitchCase$|^CatchClause$/.test(child.type) && child.type !== 'ExpressionStatement') {
      collectVars(child, names);
    }
  });
}

function declare(pattern: AnyNode, names: Set<string>): void {
  switch (pattern.type) {
    case 'Identifier':
      if (WATCHED.has(String(pattern.name))) names.add(String(pattern.name));
      return;
    case 'ObjectPattern':
      for (const property of pattern.properties as AnyNode[]) {
        declare((property.type === 'RestElement' ? property.argument : property.value) as AnyNode, names);
      }
      return;
    case 'ArrayPattern':
      for (const element of pattern.elements as (AnyNode | null)[]) if (element) declare(element, names);
      return;
    case 'AssignmentPattern':
      declare(pattern.left as AnyNode, names);
      return;
    case 'RestElement':
      declare(pattern.argument as AnyNode, names);
  }
}
