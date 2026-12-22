import { hslToHex, readableText } from './color.js';

const hue = document.querySelector('#hue');
const spread = document.querySelector('#spread');
const swatches = document.querySelector('#swatches');
const message = document.querySelector('#message');

/** Five colours around the chosen hue, from dark to light. */
function createPalette(base, distance) {
  return [-2, -1, 0, 1, 2].map((step) => {
    const angle = (base + step * distance + 360) % 360;
    return hslToHex(angle, 82, 52 + step * 9);
  });
}

function render() {
  const colors = createPalette(Number(hue.value), Number(spread.value));
  document.documentElement.style.setProperty('--hue', hue.value);
  hue.nextElementSibling.value = `${hue.value}°`;
  spread.nextElementSibling.value = `${spread.value}°`;

  swatches.replaceChildren(
    ...colors.map((color) => {
      const button = document.createElement('button');
      button.className = 'swatch';
      button.textContent = color;
      button.style.background = color;
      button.style.color = readableText(color);
      button.addEventListener('click', () => choose(color));
      return button;
    }),
  );
}

async function choose(color) {
  console.log('Chosen colour:', color);
  try {
    await navigator.clipboard.writeText(color);
    message.textContent = `Copied ${color}`;
  } catch {
    message.textContent = `Selected ${color}`;
  }
}

document.querySelector('#controls').addEventListener('input', render);
render();
console.log('Palette is ready');
