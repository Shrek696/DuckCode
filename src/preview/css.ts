/** Comments and strings are matched as well, so nothing inside them is mistaken for an address. */
const TOKEN =
  /\/\*[\s\S]*?(?:\*\/|$)|(?<![\w-])url\(\s*(?:"((?:[^"\\]|\\[\s\S])*)"|'((?:[^'\\]|\\[\s\S])*)'|((?:[^\s"'()\\]|\\[\s\S])*))\s*\)|@import(?![\w-])|"((?:[^"\\\n]|\\[\s\S])*)"|'((?:[^'\\\n]|\\[\s\S])*)'|([\w-]*)\(|[);]/gi;

/**
 * Replaces the addresses in a stylesheet: in `url()`, `@import` and
 * `image-set()`. `replace` returns null for those that stay as they are.
 */
export function rewriteCss(css: string, replace: (address: string) => string | null): string {
  if (!/url\(|@import|image-set\(/i.test(css)) return css;
  const functions: string[] = [];
  let importing = false;
  return css.replace(TOKEN, (token: string, ...groups: (string | undefined)[]) => {
    const [double, single, bare, doubleString, singleString, opened] = groups;
    const inUrl = double ?? single ?? bare;
    if (inUrl !== undefined) {
      importing = false;
      const address = inUrl === '' ? null : replace(unescapeCss(inUrl));
      return address === null ? token : `url(${quoteCss(address)})`;
    }
    const string = doubleString ?? singleString;
    if (string !== undefined) {
      const isAddress = importing || /^(-webkit-)?image-set$/i.test(functions.at(-1) ?? '');
      importing = false;
      const address = isAddress ? replace(unescapeCss(string)) : null;
      return address === null ? token : quoteCss(address);
    }
    if (opened !== undefined) functions.push(opened);
    else if (token === ')') functions.pop();
    else if (token === ';') importing = false;
    else if (token.startsWith('@')) importing = true;
    return token;
  });
}

function unescapeCss(text: string): string {
  return text.replace(/\\(?:([0-9a-f]{1,6})\s?|(\r\n|[\s\S]))/gi, (_, hex: string | undefined, char: string) => {
    if (hex === undefined) return char === '\n' || char === '\r\n' ? '' : char;
    const code = Number.parseInt(hex, 16);
    return code === 0 || code > 0x10ffff ? '\ufffd' : String.fromCodePoint(code);
  });
}

function quoteCss(address: string): string {
  return `"${address.replace(/["\\\n]/g, (char) => (char === '\n' ? '' : `\\${char}`))}"`;
}
