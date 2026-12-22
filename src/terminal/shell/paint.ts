/** Colours by their place in the theme's palette, so every theme decides how they look. */
const paint =
  (on: number, off = 39) =>
  (text: string): string =>
    `\u001b[${on}m${text}\u001b[${off}m`;

export const bold = paint(1, 22);
export const red = paint(31);
export const green = paint(32);
export const yellow = paint(33);
export const blue = paint(34);
export const cyan = paint(36);
export const quiet = paint(90);
