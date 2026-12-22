import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test as base, type Page } from '@playwright/test';
import type { RunOutcome, SimpleRequest } from './main';

export const HARNESS_URL = `http://localhost:${process.env.HARNESS_PORT ?? 4183}`;

export interface RunOptions {
  stopAfterMs?: number;
  input?: string[];
}

/** A web server the sandbox must not reach. It remembers who came anyway. */
export interface OtherSite {
  origin: string;
  hits: string[];
}

interface WorkerFixtures {
  /** The harness page, shared by the tests of a file. Runs start clean anyway. */
  harness: Page;
  run: (request: SimpleRequest, options?: RunOptions) => Promise<RunOutcome>;
  otherSite: OtherSite;
}

export const test = base.extend<object, WorkerFixtures>({
  harness: [
    async ({ browser }, use) => {
      const context = await browser.newContext({ baseURL: HARNESS_URL });
      const page = await context.newPage();
      await page.goto('/');
      await page.waitForFunction(() => 'harness' in window);
      await use(page);
      await context.close();
    },
    { scope: 'worker' },
  ],

  run: [
    async ({ harness }, use) => {
      await use((request, options = {}) =>
        harness.evaluate(([r, o]) => window.harness.run(r, o), [request, options] as const),
      );
    },
    { scope: 'worker' },
  ],

  otherSite: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const hits: string[] = [];
      const server: Server = createServer((request, response) => {
        hits.push(`${request.method} ${request.url}`);
        response.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'text/javascript' });
        response.end('export default 1');
      });
      server.on('upgrade', (request, socket) => {
        hits.push(`UPGRADE ${request.url}`);
        socket.destroy();
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      await use({ origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, hits });
      server.close();
    },
    { scope: 'worker' },
  ],
});

export { expect } from '@playwright/test';
