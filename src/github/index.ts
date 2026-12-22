/**
 * Import of public GitHub repositories, without an account and without a token.
 *
 * Questions go to api.github.com, files come from raw.githubusercontent.com,
 * and the policy of the app allows no other address of GitHub. Whatever arrives
 * is checked, and nothing of it runs here.
 */
export { parseRepoUrl } from './address';
export { downloadImport } from './download';
export { planImport } from './plan';
export { getRepo, listBranches } from './repo';
