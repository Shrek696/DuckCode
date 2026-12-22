/** Replaces the addresses in a `srcset` and keeps the widths and densities. */
export function rewriteSrcset(srcset: string, replace: (address: string) => string | null): string {
  const candidates: string[] = [];
  let rest = srcset.replace(/^[\s,]+/, '');
  while (rest !== '') {
    let address = /^\S+/.exec(rest)![0];
    rest = rest.slice(address.length);
    let descriptor = '';
    if (address.endsWith(',')) {
      address = address.replace(/,+$/, '');
    } else {
      descriptor = /^(?:[^,(]|\([^)]*\)?)*/.exec(rest)![0];
      rest = rest.slice(descriptor.length);
    }
    candidates.push(`${replace(address) ?? address} ${descriptor.trim()}`.trim());
    rest = rest.replace(/^[\s,]+/, '');
  }
  return candidates.join(', ');
}
