import { menuItems } from '../app/commands';
import { runnable } from '../app/engine';
import { runProgram } from '../app/execute';
import { languageForPath } from '../editor/languages';
import type { MenuItem } from '../ui/Menu';
import { basename } from '../vfs/paths';

/** The right-click menu of the code. Only offers what works for the language. */
export function editorMenu(path: string): MenuItem[] {
  const language = languageForPath(path);
  const items: MenuItem[] = [];
  if (runnable(path)) {
    items.push({ label: `Run ${basename(path)}`, icon: 'play', onSelect: () => void runProgram(path) });
    items.push(...menuItems(['run.selection', '-']));
  }
  if (language.support === 'full') {
    items.push(
      ...menuItems([
        'editor.action.revealDefinition',
        'editor.action.peekDefinition',
        'editor.action.goToReferences',
        'editor.action.rename',
        '-',
      ]),
    );
  }
  items.push(
    ...menuItems([
      'editor.action.clipboardCutAction',
      'editor.action.clipboardCopyAction',
      'editor.action.clipboardPasteAction',
      '-',
      'editor.action.commentLine',
      'editor.action.selectHighlights',
    ]),
  );
  if (language.formatter) items.push(...menuItems(['editor.action.formatDocument']));
  items.push(...menuItems(['-', 'palette']));
  return items;
}
