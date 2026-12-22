/** Translates what a terminal sends for the keyboard into names. */
export type Input = { type: 'text' | 'paste'; text: string } | { type: 'key'; key: string };

const PASTE_START = '\u001b[200~';
const PASTE_END = '\u001b[201~';

const FINALS: Record<string, string> = { A: 'up', B: 'down', C: 'right', D: 'left', H: 'home', F: 'end', Z: 'shift+tab' };
const NUMBERS: Record<string, string> = { 1: 'home', 2: 'insert', 3: 'delete', 4: 'end', 5: 'pageup', 6: 'pagedown', 7: 'home', 8: 'end' };
const CONTROLS: Record<string, string> = {
  '\r': 'enter', '\n': 'enter', '\t': 'tab', '\u007f': 'backspace', '\b': 'ctrl+backspace', '\u001b': 'escape',
};

export function readInput(data: string): Input[] {
  if (data.startsWith(PASTE_START)) {
    const text = data.slice(PASTE_START.length).replaceAll(PASTE_END, '');
    return [{ type: 'paste', text: cleanPaste(text) }];
  }
  const inputs: Input[] = [];
  let text = '';
  const key = (name: string): void => {
    if (text) inputs.push({ type: 'text', text });
    text = '';
    if (name) inputs.push({ type: 'key', key: name });
  };
  for (let at = 0; at < data.length; ) {
    const char = data[at]!;
    const sequence = char === '\u001b' ? /^\u001b(?:\[([\d;]*)([A-Za-z~])|O([A-Za-z])|([^\u001b[O]))/s.exec(data.slice(at, at + 20)) : null;
    if (sequence) {
      const [all, parameters, final, application, letter] = sequence;
      key(letter ? withAlt(letter) : nameOf(parameters ?? '', final ?? application!));
      at += all.length;
    } else {
      if (char < ' ' || char === '\u007f') key(CONTROLS[char] ?? `ctrl+${String.fromCharCode(char.charCodeAt(0) + 96)}`);
      else text += char;
      at++;
    }
  }
  key('');
  return inputs;
}

function nameOf(parameters: string, final: string): string {
  const [number = '', modifier = '1'] = parameters.split(';');
  const name = final === '~' ? NUMBERS[number] : FINALS[final];
  if (!name) return '';
  const bits = Number(modifier) - 1;
  return `${bits & 4 ? 'ctrl+' : ''}${bits & 2 ? 'alt+' : ''}${bits & 1 ? 'shift+' : ''}${name}`;
}

function withAlt(letter: string): string {
  const control = CONTROLS[letter];
  return `alt+${control ?? letter.toLowerCase()}`;
}

/** Pasted text is text: it can't press keys or bring escape sequences along. */
function cleanPaste(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '');
}
