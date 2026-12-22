/**
 * Finds the tags in a page without building a document from it.
 *
 * The preview changes addresses and scripts in place and leaves every other
 * character alone, so the browser's own parser still sees the page as written,
 * mistakes included. This scanner follows the tokenizer of the HTML standard
 * closely enough to agree with it on where tags and attributes are.
 */
export interface HtmlAttribute {
  /** Lower case. */
  name: string;
  /** With character references resolved. */
  value: string;
  /** Where the value sits in the source, quotes excluded. */
  start: number;
  end: number;
  quote: '"' | "'" | '';
}

export interface HtmlTag {
  /** Lower case. */
  name: string;
  start: number;
  end: number;
  attributes: HtmlAttribute[];
  /** The content of elements that can't contain tags, such as <script>. */
  text: { start: number; end: number } | null;
}

const PLAIN_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript']);
const SPACE = /[\t\n\f\r ]/;

export function scanTags(html: string, visit: (tag: HtmlTag) => void): void {
  let index = 0;
  for (;;) {
    const start = html.indexOf('<', index);
    if (start < 0) return;
    const next = html[start + 1] ?? '';
    if (next === '!' || next === '?') {
      index = endOfMarkup(html, start);
    } else if (/[a-z]/i.test(next)) {
      const tag = readTag(html, start);
      if (!tag) return;
      index = tag.end;
      if (PLAIN_TEXT.has(tag.name)) {
        const end = tag.name === 'script' ? endOfScript(html, tag.end) : endOfText(html, tag.end, tag.name);
        tag.text = { start: tag.end, end };
        index = end;
      } else if (tag.name === 'plaintext') {
        return visit(tag);
      }
      visit(tag);
    } else if (next === '/' && /[a-z]/i.test(html[start + 2] ?? '')) {
      const tag = readTag(html, start + 1);
      if (!tag) return;
      index = tag.end;
    } else {
      index = start + 1;
    }
  }
}

/** Skips comments, the doctype and CDATA sections. */
function endOfMarkup(html: string, start: number): number {
  const after = (end: number, length: number): number => (end < 0 ? html.length : end + length);
  if (html.startsWith('<!--', start)) {
    const short = /^<!--(?:-?>)/.exec(html.slice(start, start + 6));
    if (short) return start + short[0].length;
    const end = html.slice(start + 4).search(/--!?>/);
    return end < 0 ? html.length : html.indexOf('>', start + 4 + end) + 1;
  }
  if (html.startsWith('<![CDATA[', start)) return after(html.indexOf(']]>', start), 3);
  return after(html.indexOf('>', start), 1);
}

/** Null when the page ends inside the tag, which makes browsers drop it. */
function readTag(html: string, start: number): HtmlTag | null {
  let index = start + 1;
  while (index < html.length && !SPACE.test(html[index]!) && html[index] !== '/' && html[index] !== '>') index++;
  const tag: HtmlTag = { name: html.slice(start + 1, index).toLowerCase(), start, end: 0, attributes: [], text: null };

  while (index < html.length) {
    const char = html[index]!;
    if (char === '>') return { ...tag, end: index + 1 };
    if (char === '/' || SPACE.test(char)) {
      index++;
      continue;
    }
    const nameStart = index++;
    while (index < html.length && !/[\t\n\f\r />=]/.test(html[index]!)) index++;
    const name = html.slice(nameStart, index).toLowerCase();
    let cursor = index;
    while (cursor < html.length && SPACE.test(html[cursor]!)) cursor++;
    let attribute: HtmlAttribute = { name, value: '', start: index, end: index, quote: '' };
    if (html[cursor] === '=') {
      cursor++;
      while (cursor < html.length && SPACE.test(html[cursor]!)) cursor++;
      const mark = html[cursor];
      if (mark === '"' || mark === "'") {
        const end = html.indexOf(mark, cursor + 1);
        if (end < 0) return null;
        attribute = { name, value: '', start: cursor + 1, end, quote: mark };
        index = end + 1;
      } else {
        const valueStart = cursor;
        while (cursor < html.length && !SPACE.test(html[cursor]!) && html[cursor] !== '>') cursor++;
        attribute = { name, value: '', start: valueStart, end: cursor, quote: '' };
        index = cursor;
      }
      attribute.value = decodeEntities(html.slice(attribute.start, attribute.end));
    }
    // Of two attributes with the same name, browsers keep the first.
    if (!tag.attributes.some((known) => known.name === name)) tag.attributes.push(attribute);
  }
  return null;
}

function endOfText(html: string, from: number, name: string): number {
  const end = new RegExp(`</${name}(?=[\\t\\n\\f\\r />])`, 'gi');
  end.lastIndex = from;
  return end.exec(html)?.index ?? html.length;
}

/** `<!-- <script> </script> -->` inside a script hides that end tag. */
function endOfScript(html: string, from: number): number {
  const mark = /<!--|-->|<(\/?)script(?=[\t\n\f\r />])/gi;
  mark.lastIndex = from;
  let inComment = false;
  let nested = false;
  for (let match = mark.exec(html); match; match = mark.exec(html)) {
    if (match[0] === '<!--') inComment = true;
    else if (match[0] === '-->') inComment = nested = false;
    else if (match[1] === '') nested = inComment;
    else if (nested) nested = false;
    else return match.index;
  }
  return html.length;
}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', hellip: '…',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', times: '×', euro: '€',
  aring: 'å', auml: 'ä', ouml: 'ö', Aring: 'Å', Auml: 'Ä', Ouml: 'Ö', eacute: 'é', uuml: 'ü', ntilde: 'ñ',
};

/** The references that occur in addresses and event handlers. Others stay as written. */
export function decodeEntities(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+));?/gi, (match, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) return ENTITIES[name] ?? match;
    const code = Number.parseInt(decimal ?? hex!, decimal ? 10 : 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
  });
}

export function encodeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

export function attributeOf(tag: HtmlTag, name: string): string | undefined {
  return tag.attributes.find((attribute) => attribute.name === name)?.value;
}

export type ScriptKind = 'classic' | 'module' | 'importmap' | 'data';

const SCRIPT_TYPES = /^(?:(?:text|application)\/(?:x-)?(?:java|ecma|j|live)script(?:1\.[0-5])?)$/i;

/** What the browser does with a <script> of this type. */
export function scriptKind(type: string | null | undefined): ScriptKind {
  const plain = (type ?? '').trim().toLowerCase();
  if (plain === '' || SCRIPT_TYPES.test(plain)) return 'classic';
  return plain === 'module' || plain === 'importmap' ? plain : 'data';
}
