/** Parts of the app that load when they are first needed. */
export const loadTerminal = () => import('../terminal');
export const loadPreview = () => import('../preview');
export const loadArchive = () => import('../archive');
export const loadGitHub = () => import('../github');
