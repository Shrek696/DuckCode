/**
 * The browser's own functions, kept from before the page could replace them.
 *
 * Pages patch built-ins for good and bad reasons. What the runtime does must not
 * depend on that, and the port to the outside must not leak through a patched
 * method.
 */
export const natives = {
  setTimeout: window.setTimeout.bind(window),
  clearTimeout: window.clearTimeout.bind(window),
  now: performance.now.bind(performance),
  createObjectURL: URL.createObjectURL.bind(URL),
  location: window.location,
  addEventListener: window.addEventListener.bind(window),
  getAttribute: Element.prototype.getAttribute,
  setAttribute: Element.prototype.setAttribute,
  removeAttribute: Element.prototype.removeAttribute,
  open: document.open.bind(document),
  write: document.write.bind(document),
  close: document.close.bind(document),
  fetch: window.fetch.bind(window),
  defineProperty: Object.defineProperty,
};

/** Replaces or adds a property the way built-in ones are defined. */
export function define(target: object, name: PropertyKey, value: unknown): void {
  natives.defineProperty(target, name, { value, configurable: true, enumerable: true, writable: true });
}

export function defineAccessor(target: object, name: PropertyKey, get: () => unknown, set?: (value: never) => void): void {
  natives.defineProperty(target, name, { get, set, configurable: true, enumerable: true });
}
