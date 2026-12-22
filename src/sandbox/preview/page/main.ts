import { pathOf, urlOf } from '../../../preview/site';
import type { InspectOptions } from '../../workers/javascript/inspect';
import { HELLO, type PageBoot } from '../protocol';
import { openChannel } from './channel';
import { installConsole } from './console';
import { installElements } from './elements';
import { createErrorReporter } from './errors';
import { createLoopGuard } from './guard';
import { natives } from './natives';
import { createNavigation } from './navigation';
import { Places } from './places';
import { installRequests } from './requests';
import { Resources } from './resources';
import { rewriteHtml, type PageParts } from './rewrite';
import { installScriptSupport } from './scripts';
import { installStorage } from './storage';

/**
 * Runs inside the frame that shows the user's page, before anything of the page.
 *
 * It waits for the project's files, sets up what a page expects from a browser
 * and a web server, and then writes the page into its own document. The
 * document keeps its policy and its sandbox, whatever the page does to the
 * functions defined here: they are conveniences, not barriers.
 */
function showPage(boot: PageBoot, port: MessagePort): void {
  const page = pathOf(boot.url)!;
  const channel = openChannel(port);
  const resources = new Resources(boot);
  const places = new Places(resources);
  const inspection: Partial<InspectOptions> = { renderError: (error) => places.render(error) };
  const errors = createErrorReporter(channel, places, resources, page, inspection);
  const guard = createLoopGuard();
  const navigation = createNavigation(boot, channel);

  installConsole(channel, places, inspection);
  installStorage(boot.state, (area, key, value) => channel.send({ type: 'state', area, key, value }));
  installDialogs(() => guard.pause());
  installRequests({
    resources,
    page,
    network: boot.options.network,
    missing: errors.missing,
    blocked: (url, directive) => channel.send({ type: 'blocked', url, directive }),
  });
  const elements = installElements(resources, page);
  installScriptSupport({ boot, resources, location: navigation.location, guard, silence: errors.silence });

  const html = rewriteHtml(resources, boot.html, urlOf(page), page, partsOf(boot, resources, page));
  // Opening the document removes every listener, so they are added afterwards.
  natives.open();
  errors.listen();
  navigation.listen();
  elements.listen();
  document.addEventListener('DOMContentLoaded', () => channel.send({ type: 'progress', stage: 'parsed' }));
  natives.addEventListener('load', () => channel.send({ type: 'progress', stage: 'loaded' }));
  natives.addEventListener('pagehide', () => channel.flush());
  natives.write(html);
  natives.close();
}

function partsOf(boot: PageBoot, resources: Resources, page: string): PageParts {
  const url = urlOf(page);
  const inline: PageParts['inline'] = new Map();
  for (const [offset, { kind, code }] of boot.inline) {
    const module = kind === 'module';
    inline.set(offset, { address: resources.script(code, module ? `${url}?inline-module=${offset}` : url), module });
  }
  let lead = '';
  if (boot.modules.size > 0) {
    const imports = Object.fromEntries([...boot.modules].map(([address]) => [address, resources.addressOf(pathOf(address)!, 'module')]));
    lead += `<script type="importmap" data-duckcode>${JSON.stringify({ imports })}</script>`;
  }
  if (boot.handlers) lead += `<script src="${resources.script(boot.handlers.code, `${url}?attributes`)}" data-duckcode></script>`;
  if (lead !== '') lead += '<script data-duckcode>__duckcode__.hide()</script>';
  return { inline, handlers: new Set(boot.handlers?.offsets), lead };
}

/** Time spent on answering a question doesn't count as an endless loop. */
function installDialogs(answered: () => void): void {
  for (const name of ['alert', 'confirm', 'prompt', 'print'] as const) {
    const show = window[name].bind(window) as (...args: unknown[]) => unknown;
    Object.defineProperty(window, name, {
      configurable: true,
      enumerable: true,
      writable: true,
      value: (...args: unknown[]) => {
        const opened = natives.now();
        const result = show(...args);
        // Browsers can suppress dialogs. Those take no time and are no excuse.
        if (natives.now() - opened > 50) answered();
        return result;
      },
    });
  }
}

const host = window.parent;
natives.addEventListener('message', function connect({ source, data, ports }: MessageEvent) {
  if (source !== host || !ports[0]) return;
  window.removeEventListener('message', connect);
  showPage(data as PageBoot, ports[0]);
});
host.postMessage(HELLO, '*');
