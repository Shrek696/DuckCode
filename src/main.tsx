import '@fontsource-variable/gabarito/wght.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import './design/base.css';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { startKeyboard } from './app/keyboard';
import { startRouting } from './app/project';
import { missingFeatures, Unsupported } from './app/Unsupported';
import { startSettingsSync } from './settings/settings';
import { eraseExpiredProjects } from './vfs/projects';

startSettingsSync();
const root = createRoot(document.getElementById('root')!);
const missing = missingFeatures();

if (missing.length > 0) {
  root.render(<Unsupported missing={missing} />);
} else {
  startKeyboard();
  startRouting();
  root.render(<App />);
  // Projects that have been in the bin for 30 days.
  window.setTimeout(() => void eraseExpiredProjects().catch(() => undefined), 5000);
}
