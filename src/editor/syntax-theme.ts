import type { IRawTheme } from '@shikijs/vscode-textmate';
import type { SyntaxColors, Theme } from '../design/themes';

/**
 * TextMate scopes, grouped by the colour role they play in a DuckCode theme.
 * More specific scopes win over general ones, wherever they stand.
 */
const ROLES: Record<Exclude<keyof SyntaxColors, 'text'>, string[]> = {
  comment: ['comment', 'punctuation.definition.comment', 'markup.quote'],
  keyword: [
    'keyword',
    'storage',
    'keyword.operator.new',
    'keyword.operator.expression',
    'keyword.operator.logical.python',
    'keyword.operator.word',
    'keyword.operator.delete',
    'keyword.operator.sizeof',
    'keyword.operator.cast',
    'keyword.operator.wordlike',
    'punctuation.definition.list.begin.markdown',
    'punctuation.definition.keyword',
    'markup.heading',
    'entity.name.section',
  ],
  string: ['string', 'punctuation.definition.string', 'markup.inline.raw', 'markup.inserted'],
  escape: [
    'constant.character.escape',
    'constant.character.format',
    'constant.other.placeholder',
    'punctuation.definition.template-expression',
    'punctuation.section.embedded',
    'storage.type.format.python',
  ],
  number: [
    'constant.numeric',
    'constant.language',
    'constant.other.color',
    'support.constant',
    'keyword.other.unit',
    'markup.changed',
  ],
  function: [
    'entity.name.function',
    'support.function',
    'variable.function',
    'meta.function-call.generic',
    'entity.name.function.decorator',
    'punctuation.definition.decorator',
    'markup.underline.link',
  ],
  type: [
    'entity.name.type',
    'entity.name.class',
    'entity.name.namespace',
    'entity.name.scope-resolution',
    'entity.other.inherited-class',
    'support.type',
    'support.class',
    'variable.language',
    'storage.type.annotation',
  ],
  variable: ['variable', 'punctuation.definition.variable', 'meta.template.expression', 'meta.embedded'],
  property: [
    'variable.other.property',
    'variable.other.object.property',
    'variable.other.member',
    'variable.other.enummember',
    'variable.object.property',
    'variable.other.constant.property',
    'support.variable.property',
    'meta.object-literal.key',
    'support.type.property-name',
    'support.type.vendored.property-name',
    'entity.name.tag.yaml',
    'meta.property-name',
  ],
  operator: [
    'keyword.operator',
    'storage.type.function.arrow',
    'punctuation',
    'meta.brace',
    'punctuation.definition.tag',
    'punctuation.definition.dictionary',
  ],
  tag: ['entity.name.tag', 'meta.diff.header', 'meta.diff.range'],
  attribute: ['entity.other.attribute-name', 'variable.parameter.function.language.special'],
  regexp: ['string.regexp', 'constant.other.character-class.regexp', 'punctuation.definition.group.regexp'],
  invalid: ['invalid', 'markup.deleted'],
};

const NAMES = ['text', ...Object.keys(ROLES)] as (keyof SyntaxColors)[];

/** A stand-in colour per role: "#000010", "#000011"... */
const marker = (index: number): string => `#0000${(16 + index).toString(16)}`.toUpperCase();

/**
 * The theme the tokenizer works with holds markers instead of colours, so
 * switching themes only swaps the colour table and never re-reads a file.
 */
export const MARKER_THEME: IRawTheme = {
  name: 'duckcode',
  settings: [
    { settings: { foreground: marker(0), background: '#000001' } },
    ...Object.entries(ROLES).map(([role, scope]) => ({
      scope,
      settings: { foreground: marker(NAMES.indexOf(role as keyof SyntaxColors)) },
    })),
    { scope: ['markup.bold', 'markup.heading', 'entity.name.section'], settings: { fontStyle: 'bold' } },
    { scope: ['markup.italic'], settings: { fontStyle: 'italic' } },
    { scope: ['markup.strikethrough'], settings: { fontStyle: 'strikethrough' } },
  ],
};

/** Turns the tokenizer's table of markers into the colours of a theme. */
export function resolveColorMap(markers: string[], theme: Theme): string[] {
  const colors = new Map(NAMES.map((name, index) => [marker(index), theme.syntax[name]]));
  colors.set('#000001', theme.ui.editor);
  return markers.map((entry) => colors.get(entry?.toUpperCase()) ?? theme.syntax.text);
}
