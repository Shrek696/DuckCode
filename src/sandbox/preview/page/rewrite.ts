import { encodeAttribute, scanTags, scriptKind, attributeOf, type HtmlTag } from '../../../preview/html';
import { rewriteSrcset } from '../../../preview/srcset';
import { parseUrl, SITE_ORIGIN } from '../../../preview/site';
import type { Resources, Use } from './resources';

/** Attributes the browser loads something for right away, by element. */
const LOADED: Record<string, string[]> = {
  img: ['src', 'srcset'],
  source: ['src', 'srcset'],
  script: ['src'],
  link: ['href', 'imagesrcset'],
  audio: ['src'],
  video: ['src', 'poster'],
  track: ['src'],
  embed: ['src'],
  object: ['data'],
  input: ['src'],
  image: ['href', 'xlink:href'],
  feimage: ['href', 'xlink:href'],
  use: ['href', 'xlink:href'],
  body: ['background'],
  table: ['background'],
  td: ['background'],
  th: ['background'],
};
export const LOADED_ELEMENTS = Object.keys(LOADED).join(',');
export const LOADED_ATTRIBUTES = [...new Set(Object.values(LOADED).flat())];

export function isLoaded(element: string, attribute: string): boolean {
  return LOADED[element]?.includes(attribute) ?? false;
}

/** What an attribute has to say so that the browser finds the file. Null for no change. */
export function rewriteValue(
  resources: Resources,
  attribute: string,
  value: string,
  base: string,
  from: string,
  use: Use,
): string | null {
  if (attribute === 'srcset' || attribute === 'imagesrcset') {
    const changed = rewriteSrcset(value, (address) => resources.resolve(address, base, from));
    return changed === value ? null : changed;
  }
  return resources.resolve(value, base, from, use);
}

export interface PageParts {
  /** Code of the scripts in the page, by offset. */
  inline: Map<number, { address: string; module: boolean }>;
  /** Offsets of attributes like onclick that were turned into functions. */
  handlers: Set<number>;
  /** Goes in front of everything the page itself contains. */
  lead: string;
}

const NO_PARTS: PageParts = { inline: new Map(), handlers: new Set(), lead: '' };

/**
 * Fills in addresses in a piece of HTML: the page itself, or what a script
 * assigns to `innerHTML`. Everything else stays exactly as written.
 */
export function rewriteHtml(resources: Resources, html: string, base: string, from: string, parts = NO_PARTS): string {
  let output = '';
  let copied = 0;
  const replace = (start: number, end: number, text: string): void => {
    output += html.slice(copied, start) + text;
    copied = end;
  };
  let currentBase = base;
  let hasBase = false;
  let leadAt = leadPosition(html);

  scanTags(html, (tag) => {
    if (parts.lead !== '' && leadAt >= 0 && tag.end > leadAt && tag.name !== 'html') {
      const at = tag.name === 'head' ? tag.end : tag.start;
      replace(at, at, parts.lead);
      leadAt = -1;
    }
    if (tag.name === 'base' && !hasBase) {
      const url = parseUrl(attributeOf(tag, 'href') ?? '', base);
      if (url?.origin === SITE_ORIGIN) currentBase = url.href;
      hasBase = true;
    }
    if (tag.name === 'meta' && isMetaCommand(tag)) return replace(tag.start, tag.end, '');
    if (tag.name === 'link' && !loadsOwnFile(tag, currentBase)) return replace(tag.start, tag.end, '');
    if (tag.name === 'script' && scriptKind(attributeOf(tag, 'type')) === 'importmap') {
      return replace(tag.start, tag.text!.end, '<script type="application/json">');
    }

    const script = tag.name === 'script' ? parts.inline.get(tag.text!.start) : undefined;
    if (script && attributeOf(tag, 'src') === undefined) {
      // As a file of its own, the browser reports errors at the right place. An
      // ordinary inline script runs at once, which `async` would change here.
      const attributes = tag.attributes.filter(({ name }) => script.module || (name !== 'async' && name !== 'defer'));
      const rest = attributes.map(({ name, value }) => ` ${name}="${encodeAttribute(value)}"`).join('');
      return replace(tag.start, tag.end, `<script${rest} src="${script.address}">`);
    }

    const changes = tag.attributes.flatMap((attribute): { start: number; end: number; text: string }[] => {
      const { name, value, start, end, quote } = attribute;
      let changed: string | null = null;
      if (parts.handlers.has(start) && name.startsWith('on')) {
        changed = `return __duckcode__.handle(${start},this,event)`;
      } else if (name === 'style') {
        const css = resources.css(value, currentBase, from);
        if (css !== value) changed = css;
      } else if (isLoaded(tag.name, name)) {
        changed = rewriteValue(resources, name, value, currentBase, from, useOf(tag));
      } else if (name === 'integrity' && loadsOwnFile(tag, currentBase, true)) {
        // The hash is that of the original file.
        return [quote === '' ? { start: start - name.length - 1, end, text: '' } : { start: start - name.length - 2, end: end + 1, text: '' }];
      }
      if (changed === null) return [];
      return [quote === '' ? { start, end, text: `"${encodeAttribute(changed)}"` } : {
        start, end, text: quote === '"' ? encodeAttribute(changed) : changed.replace(/&/g, '&amp;').replace(/'/g, '&#39;'),
      }];
    });
    for (const { start, end, text } of changes) replace(start, end, text);
    if (tag.name === 'style' && tag.text) {
      const css = html.slice(tag.text.start, tag.text.end);
      const changed = resources.css(css, currentBase, from);
      if (changed !== css) replace(tag.text.start, tag.text.end, changed);
    }
  });
  if (parts.lead !== '' && leadAt >= 0) replace(leadAt, leadAt, parts.lead);
  return output + html.slice(copied);
}

/** Behind the doctype, or the browser would switch to quirks mode. */
function leadPosition(html: string): number {
  return /^(?:\s|<!--[\s\S]*?-->)*<!doctype[^>]*>/i.exec(html)?.[0].length ?? 0;
}

function useOf(tag: HtmlTag): Use {
  if (tag.name !== 'script') return 'other';
  const kind = scriptKind(attributeOf(tag, 'type'));
  return kind === 'module' ? 'module' : kind === 'classic' ? 'script' : 'other';
}

/** Refreshes are carried out by the runtime, and a policy of the page's own would block its own files here. */
function isMetaCommand(tag: HtmlTag): boolean {
  const command = attributeOf(tag, 'http-equiv')?.toLowerCase();
  return command === 'refresh' || command === 'content-security-policy';
}

/** Hints to load a file early are pointless when everything is in memory already. */
function loadsOwnFile(tag: HtmlTag, base: string, strictly = false): boolean {
  const address = attributeOf(tag, tag.name === 'link' ? 'href' : 'src') ?? '';
  const isOwn = parseUrl(address, base)?.origin === SITE_ORIGIN;
  if (strictly) return isOwn;
  const rel = attributeOf(tag, 'rel')?.toLowerCase() ?? '';
  return !(isOwn && /\b(?:preload|modulepreload|prefetch|prerender|manifest)\b/.test(rel));
}
