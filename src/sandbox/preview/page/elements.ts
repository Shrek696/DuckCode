import { scriptKind } from '../../../preview/html';
import { define, natives } from './natives';
import type { Resources, Use } from './resources';
import { isLoaded, LOADED_ATTRIBUTES, LOADED_ELEMENTS, rewriteHtml, rewriteValue } from './rewrite';

type Anything = Record<PropertyKey, unknown>;

/** Properties that hold an address the browser loads, and the attribute behind each. */
const PROPERTIES: [prototype: object, property: string, attribute: string][] = [
  [HTMLImageElement.prototype, 'src', 'src'],
  [HTMLImageElement.prototype, 'srcset', 'srcset'],
  [HTMLSourceElement.prototype, 'src', 'src'],
  [HTMLSourceElement.prototype, 'srcset', 'srcset'],
  [HTMLScriptElement.prototype, 'src', 'src'],
  [HTMLLinkElement.prototype, 'href', 'href'],
  [HTMLMediaElement.prototype, 'src', 'src'],
  [HTMLVideoElement.prototype, 'poster', 'poster'],
  [HTMLTrackElement.prototype, 'src', 'src'],
  [HTMLEmbedElement.prototype, 'src', 'src'],
  [HTMLObjectElement.prototype, 'data', 'data'],
  [HTMLInputElement.prototype, 'src', 'src'],
  [HTMLBodyElement.prototype, 'background', 'background'],
];

/**
 * Makes the addresses work that scripts put into the page.
 *
 * A script that sets `img.src = 'photo.png'` gets the file, and still reads back
 * the address it has set. What can't be caught at once, such as a cloned
 * template, is noticed by an observer before the browser gets to load it.
 */
export function installElements(resources: Resources, page: string): { listen(): void } {
  const useOf = (element: Element): Use => {
    if (element.localName !== 'script') return 'other';
    const kind = scriptKind(natives.getAttribute.call(element, 'type'));
    return kind === 'module' ? 'module' : kind === 'classic' ? 'script' : 'other';
  };
  const loadable = (element: Element, attribute: string, value: string): string =>
    rewriteValue(resources, attribute, value, document.baseURI, page, useOf(element)) ?? value;
  const written = (value: string): string =>
    value.includes('blob:') ? value.replace(/blob:null\/[\w-]+(?:#[^\s,"'<>)]*)?/g, (address) => resources.original(address)) : value;

  for (const [prototype, property, attribute] of PROPERTIES) {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, property);
    if (!descriptor?.get || !descriptor.set) continue;
    const { get, set } = descriptor;
    natives.defineProperty(prototype, property, {
      ...descriptor,
      get(this: Element) {
        const value = get.call(this) as string;
        if (!value.includes('blob:')) return value;
        const original = written(value);
        return attribute === 'srcset' || original.startsWith('blob:') ? original : new URL(original, document.baseURI).href;
      },
      set(this: Element, value: unknown) {
        set.call(this, loadable(this, attribute, String(value)));
      },
    });
  }
  for (const prototype of [HTMLImageElement.prototype, HTMLMediaElement.prototype]) {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, 'currentSrc')!;
    natives.defineProperty(prototype, 'currentSrc', {
      ...descriptor,
      get(this: Element) {
        const value = descriptor.get!.call(this) as string;
        return value === '' ? value : new URL(written(value), document.baseURI).href;
      },
    });
  }

  /** `script.type = 'module'` may come after `script.src`, and changes which form of the file is needed. */
  const typeChanged = (script: Element): void => {
    const address = natives.getAttribute.call(script, 'src');
    if (address?.startsWith('blob:')) natives.setAttribute.call(script, 'src', loadable(script, 'src', written(address)));
  };
  const type = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'type')!;
  natives.defineProperty(HTMLScriptElement.prototype, 'type', {
    ...type,
    set(this: HTMLScriptElement, value: unknown) {
      type.set!.call(this, value);
      typeChanged(this);
    },
  });

  /* ----------------------------------------------------------- Attributes --- */

  const { getAttribute, setAttribute } = natives;
  define(Element.prototype, 'setAttribute', function (this: Element, name: string, value: unknown) {
    const plain = String(name).toLowerCase();
    if (isLoaded(this.localName.toLowerCase(), plain)) return setAttribute.call(this, name, loadable(this, plain, String(value)));
    setAttribute.call(this, name, value as string);
    if (plain === 'type' && this.localName === 'script') typeChanged(this);
  });
  define(Element.prototype, 'getAttribute', function (this: Element, name: string) {
    const value = getAttribute.call(this, name);
    return value?.includes('blob:') ? written(value) : value;
  });
  const setAttributeNS = Element.prototype.setAttributeNS;
  define(Element.prototype, 'setAttributeNS', function (this: Element, space: string | null, name: string, value: unknown) {
    const isAddress = isLoaded(this.localName.toLowerCase(), String(name).toLowerCase());
    setAttributeNS.call(this, space, name, isAddress ? loadable(this, 'href', String(value)) : (value as string));
  });

  /* ------------------------------------------------------------- Markup ----- */

  const rewrite = (html: unknown): string => {
    const text = String(html);
    return /src|href|poster|data|url\(|import|background/i.test(text) ? rewriteHtml(resources, text, document.baseURI, page) : text;
  };
  for (const prototype of [Element.prototype, ShadowRoot.prototype] as unknown as Anything[]) {
    for (const property of ['innerHTML', 'outerHTML']) {
      const descriptor = Object.getOwnPropertyDescriptor(prototype, property);
      if (!descriptor?.set || !descriptor.get) continue;
      const { get, set } = descriptor;
      natives.defineProperty(prototype, property, {
        ...descriptor,
        get(this: Element) {
          return written(get.call(this) as string);
        },
        set(this: Element, html: unknown) {
          // The text of a style element is no markup. The observer takes care of it.
          const isMarkup = html !== null && !/^(?:style|script)$/.test(this.localName);
          set.call(this, isMarkup ? rewrite(html) : html);
        },
      });
    }
    const setUnsafe = prototype.setHTMLUnsafe as ((html: string, options?: unknown) => void) | undefined;
    if (setUnsafe) {
      define(prototype, 'setHTMLUnsafe', function (this: Element, html: unknown, options?: unknown) {
        setUnsafe.call(this, rewrite(html), options);
      });
    }
  }
  const { insertAdjacentHTML, attachShadow } = Element.prototype;
  define(Element.prototype, 'insertAdjacentHTML', function (this: Element, position: InsertPosition, html: unknown) {
    insertAdjacentHTML.call(this, position, rewrite(html));
  });
  const { createContextualFragment } = Range.prototype;
  define(Range.prototype, 'createContextualFragment', function (this: Range, html: unknown) {
    return createContextualFragment.call(this, rewrite(html));
  });
  define(Document.prototype, 'write', (...html: unknown[]) => natives.write(rewrite(html.join(''))));
  define(Document.prototype, 'writeln', (...html: unknown[]) => natives.write(`${rewrite(html.join(''))}\n`));

  /* ------------------------------------------------------------ Observer ---- */

  const fixAttribute = (element: Element, name: string): void => {
    if (name === 'style') {
      const css = getAttribute.call(element, 'style');
      if (!css?.includes('url(')) return;
      const changed = resources.css(css, document.baseURI, page);
      if (changed !== css) setAttribute.call(element, 'style', changed);
      return;
    }
    if (!isLoaded(element.localName.toLowerCase(), name)) return;
    const value = getAttribute.call(element, name);
    if (value === null || value.includes('blob:')) return;
    const changed = loadable(element, name, value);
    if (changed !== value) setAttribute.call(element, name, changed);
  };
  const fixStyleSheet = (element: Element): void => {
    const css = element.textContent ?? '';
    const changed = resources.css(css, document.baseURI, page);
    if (changed !== css) element.textContent = changed;
  };
  const fix = (element: Element): void => {
    if (element.localName === 'style') return fixStyleSheet(element);
    for (const { name } of [...element.attributes]) {
      if (name === 'style' || LOADED_ATTRIBUTES.includes(name)) fixAttribute(element, name);
    }
  };
  const selector = `${LOADED_ELEMENTS},style,[style*="url("]`;
  const observer = new MutationObserver((records) => {
    for (const { type: kind, target, attributeName, addedNodes } of records) {
      if (kind === 'attributes') {
        fixAttribute(target as Element, attributeName!);
        continue;
      }
      if (target instanceof HTMLStyleElement) fixStyleSheet(target);
      for (const node of addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches(selector)) fix(node);
        if (node.firstElementChild) node.querySelectorAll(selector).forEach(fix);
      }
    }
  });
  const observe = (root: Node): void =>
    observer.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [...LOADED_ATTRIBUTES, 'style'],
    });
  define(Element.prototype, 'attachShadow', function (this: Element, init: ShadowRootInit) {
    const root = attachShadow.call(this, init);
    observe(root);
    return root;
  });

  return { listen: () => observe(document) };
}
