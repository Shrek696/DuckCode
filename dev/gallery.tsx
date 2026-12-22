/** Design system gallery for contributors: `npm run dev`, then /dev/gallery.html */
import '@fontsource-variable/gabarito';
import '@fontsource-variable/jetbrains-mono';
import '../src/design/base.css';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Duck, Wordmark } from '../src/brand/Duck';
import { Waterline } from '../src/brand/Waterline';
import { Wing, type WingMood } from '../src/brand/Wing';
import { applyTheme, getTheme, THEMES, type ThemeId } from '../src/design/themes';
import { Button, IconButton } from '../src/ui/Button';
import { Checkbox, Segmented, Select, Stepper, Switch, TextField } from '../src/ui/fields';
import { FileIcon } from '../src/ui/FileIcon';
import { Icon } from '../src/ui/Icon';
import { ICONS, type IconName } from '../src/ui/icons';
import { EmptyState, Progress } from '../src/ui/layout';
import { toast, ToastLayer } from '../src/ui/toast';
import { TooltipLayer } from '../src/ui/Tooltip';

const FILES = 'index.html style.css main.js app.jsx main.ts App.tsx main.py query.sql index.php main.c lib.h main.cpp Program.cs Main.java Main.kt main.swift main.rs main.go data.json README.md feed.xml config.yaml run.sh table.csv notes.txt logo.svg photo.png shop.sqlite archive.zip LICENSE Makefile'.split(' ');
const MOODS: WingMood[] = ['idle', 'running', 'success', 'failure', 'stopped'];

function Gallery() {
  const [theme, setTheme] = useState<ThemeId>((new URLSearchParams(location.search).get('theme') as ThemeId) ?? 'duck-dark');
  const [on, setOn] = useState(true);
  const [size, setSize] = useState(14);
  applyTheme(getTheme(theme));
  const ui = getTheme(theme).ui;
  return (
    <main style={{ padding: 24, display: 'grid', gap: 22, height: '100vh', overflow: 'auto', gridTemplateColumns: '1fr 1fr', alignContent: 'start' }}>
      <header style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: 28 }}>
        <Wordmark size={40} />
        <Wordmark size={24} />
        <Duck size={150} glint label="DuckCode" />
        <Segmented label="Theme" value={theme} options={THEMES.map((t) => ({ value: t.id, label: t.name }))} onChange={setTheme} />
      </header>
      <section style={{ gridColumn: '1 / -1', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {(Object.keys(ICONS) as IconName[]).map((name) => (
          <span key={name} style={{ width: 74, textAlign: 'center', fontSize: 10, color: 'var(--text-3)' }}>
            <span style={{ display: 'block', color: 'var(--text)' }}><Icon name={name} size={24} /></span>{name}
          </span>
        ))}
      </section>
      <section style={{ gridColumn: '1 / -1', display: 'flex', flexWrap: 'wrap', gap: '6px 18px', background: 'var(--surface)', padding: 14 }}>
        {FILES.map((file) => <span key={file} style={{ display: 'inline-flex', gap: 7, alignItems: 'center' }}><FileIcon path={`/${file}`} />{file}</span>)}
      </section>
      <section style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <Button variant="primary" size="lg" icon="plus">New project</Button>
        <Button variant="primary" icon="play">Run main.py</Button>
        <Button>Cancel</Button><Button variant="ghost" icon="upload">Import ZIP</Button><Button variant="danger" icon="trash">Delete</Button>
        <Button variant="primary" disabled>Create</Button>
        <IconButton icon="split" label="Split editor" keys="Ctrl+\" /><IconButton icon="wrap" label="Word wrap" active /><IconButton icon="trash" label="Delete" disabled />
        <Button size="sm" onClick={() => toast({ tone: 'success', title: 'Project exported', detail: 'weather-report.zip, 12 KB' })}>Toast</Button>
        <Button size="sm" onClick={() => toast({ tone: 'error', title: 'Import failed', detail: 'The archive is encrypted. Export it without a password and try again.' })}>Error toast</Button>
      </section>
      <section style={{ display: 'grid', gap: 12, gridTemplateColumns: '1fr 1fr', alignItems: 'end' }}>
        <TextField label="Project name" value="weather-report" onChange={() => {}} />
        <TextField label="Repository" icon="github" placeholder="https://github.com/owner/repository" value="" onChange={() => {}} error="That isn’t a GitHub repository address." />
        <Select label="Font" value="jb" options={[{ value: 'jb', label: 'JetBrains Mono' }, { value: 'g', label: 'Geist Mono' }]} onChange={() => {}} />
        <span style={{ display: 'flex', gap: 14, alignItems: 'center' }}><Switch label="Minimap" checked={on} onChange={setOn} /><Checkbox label="Match case" checked={on} onChange={setOn} /><Stepper label="Font size" value={size} min={8} max={32} onChange={setSize} /></span>
      </section>
      <section style={{ display: 'flex', gap: 26, alignItems: 'center' }}>
        {MOODS.map((mood) => <span key={mood} style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><Wing mood={mood} />{mood}</span>)}
      </section>
      <section style={{ display: 'grid', gap: 10 }}>
        <div style={{ position: 'relative', height: 12 }}><Waterline active /></div>
        <div style={{ position: 'relative', height: 12 }}><Waterline active={false} /></div>
        <Progress label="Download" value={0.62} /><Progress label="Loading" value={null} />
      </section>
      <section style={{ display: 'flex', gridColumn: '1 / -1', gap: 4 }}>
        {(['frame', 'editor', 'surface', 'raised', 'overlay', 'line', 'lineStrong', 'textOff', 'text3', 'text2', 'text', 'accent', 'glint', 'warm', 'bad'] as const).map((key) => (
          <span key={key} style={{ flex: 1, fontSize: 10 }}><span style={{ display: 'block', height: 40, background: ui[key], border: '1px solid var(--line)' }} />{key}</span>
        ))}
      </section>
      <section style={{ gridColumn: '1 / -1', background: 'var(--editor)', height: 250 }}>
        <EmptyState duck title="Nothing open" actions={<Button size="sm">Open a file</Button>}>Pick a file on the left, or press Ctrl+P to jump to one by name.</EmptyState>
      </section>
      <TooltipLayer /><ToastLayer />
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Gallery />);
