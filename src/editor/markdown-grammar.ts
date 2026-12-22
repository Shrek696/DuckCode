/**
 * Markdown with the languages people put in code fences. A fence is only
 * highlighted when its grammar is there before the Markdown one is compiled.
 */
import css from '@shikijs/langs/css';
import html from '@shikijs/langs/html';
import javascript from '@shikijs/langs/javascript';
import json from '@shikijs/langs/json';
import markdown from '@shikijs/langs/markdown';
import python from '@shikijs/langs/python';
import shell from '@shikijs/langs/shellscript';
import sql from '@shikijs/langs/sql';
import typescript from '@shikijs/langs/typescript';

export default [
  ...css,
  ...html,
  ...javascript,
  ...json,
  ...python,
  ...shell,
  ...sql,
  ...typescript,
  ...markdown,
];
