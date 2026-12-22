import type { ProjectFs } from '../../vfs/types';
import { ShellSyntaxError, type Part, type Word } from './parse';
import { escapePattern, expandPattern } from './wildcard';

/** Turns a word as it was typed into the arguments a command gets. */
export interface Surroundings {
  fs: ProjectFs;
  cwd: string;
  variable(name: string): string;
  /** Off for commands that take text in which * means something else. */
  patterns: boolean;
}

const MAX_WORDS = 10_000;

export function expandWord(word: Word, surroundings: Surroundings): string[] {
  return expandBraces(word.parts).flatMap((parts) => expandParts(parts, surroundings));
}

function expandParts(parts: Part[], { fs, cwd, variable, patterns }: Surroundings): string[] {
  let value = '';
  let pattern = '';
  let isPattern = false;
  let present = false;
  parts.forEach((part, index) => {
    if (part.kind === 'variable') {
      const text = variable(part.name);
      value += text;
      pattern += escapePattern(text);
      present ||= part.quoted || text !== '';
      return;
    }
    present = true;
    let { text } = part;
    if (index === 0 && !part.quoted && /^~(\/|$)/.test(text) && (text !== '~' || parts.length === 1)) {
      // The project's root is home.
      text = text === '~' ? '/' : text.slice(1);
    }
    value += text;
    pattern += part.quoted ? escapePattern(text) : text;
    isPattern ||= !part.quoted && /[*?[]/.test(text);
  });
  if (!present) return [];
  if (!isPattern || !patterns) return [value];
  const found = expandPattern(fs, cwd, pattern);
  return found.length > 0 ? found : [value];
}

/** "a{b,c}d" and "{1..3}", as in bash. */
function expandBraces(parts: Part[]): Part[][] {
  for (const [index, part] of parts.entries()) {
    if (part.kind !== 'text' || part.quoted) continue;
    const match = /\{([^{},]*(?:,[^{},]*)+|\d{1,6}\.\.\d{1,6})\}/.exec(part.text);
    if (!match) continue;
    const text = (value: string): Part => ({ kind: 'text', text: value, quoted: false });
    const before = [...parts.slice(0, index), text(part.text.slice(0, match.index))];
    const after = expandBraces([text(part.text.slice(match.index + match[0].length)), ...parts.slice(index + 1)]);
    const choices = match[1]!.includes(',') ? match[1]!.split(',') : range(match[1]!);
    if (choices.length * after.length > MAX_WORDS) throw new ShellSyntaxError('This would become more than 10,000 names.');
    return choices.flatMap((choice) => after.map((rest) => merge([...before, text(choice), ...rest])));
  }
  return [parts];
}

function range(source: string): string[] {
  const [from, to] = source.split('..').map(Number) as [number, number];
  const step = from <= to ? 1 : -1;
  return Array.from({ length: Math.min(Math.abs(to - from) + 1, MAX_WORDS + 1) }, (_, index) => String(from + index * step));
}

/** Joins neighbours again, so that "~" and patterns are seen as a whole. */
function merge(parts: Part[]): Part[] {
  const merged: Part[] = [];
  for (const part of parts) {
    const last = merged.at(-1);
    if (last?.kind === 'text' && part.kind === 'text' && last.quoted === part.quoted) {
      merged[merged.length - 1] = { ...last, text: last.text + part.text };
    } else if (part.kind !== 'text' || part.text !== '' || part.quoted) {
      merged.push(part);
    }
  }
  return merged;
}
