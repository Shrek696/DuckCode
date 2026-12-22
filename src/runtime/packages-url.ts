import { version } from 'pyodide/package.json';

/** The one third party DuckCode loads runtime files from, and only for Python packages. */
export const PACKAGE_HOST = 'cdn.jsdelivr.net';
export const PACKAGES_URL = `https://${PACKAGE_HOST}/pyodide/v${version}/pyc/`;
