import { THEMES, type SyntaxColors } from '../../../src/design/themes';
import { expect, test, type Files } from './fixture';

const colors = THEMES.find((theme) => theme.id === 'duck-dark')!.syntax;

/** "#fde20e" the way the browser reports it. */
function rgb(role: keyof SyntaxColors): string {
  const value = Number.parseInt(colors[role].slice(1), 16);
  return `rgb(${value >> 16}, ${(value >> 8) & 255}, ${value & 255})`;
}

interface Sample {
  file: string;
  language: string;
  code: string;
  /** What has to have which colour. The first place in the file counts. */
  tokens: Record<string, keyof SyntaxColors>;
}

const SAMPLES: Sample[] = [
  // These two come first because their grammars refer to many of the others.
  {
    file: 'code.rb',
    language: 'Ruby',
    code: '# a note\ndef greet(name)\n  puts "wild"\n  42\nend\n',
    tokens: { 'a note': 'comment', def: 'keyword', greet: 'function', wild: 'string', '42': 'number' },
  },
  {
    file: 'notes.md',
    language: 'Markdown',
    code: '# Ducks\n\nSome `code` and a list:\n\n- wild\n\n```js\nconst age = 42;\n```\n',
    tokens: { Ducks: 'keyword', code: 'string', const: 'keyword', '42': 'number' },
  },
  {
    file: 'page.html',
    language: 'HTML',
    code: '<!-- a note -->\n<section class="box">Hello</section>\n<script>const age = 42;</script>\n',
    tokens: { 'a note': 'comment', section: 'tag', class: 'attribute', box: 'string', const: 'keyword', '42': 'number' },
  },
  {
    file: 'style.css',
    language: 'CSS',
    code: '/* a note */\n.box {\n  width: 12px;\n  background: url("pond.png");\n}\n',
    tokens: { 'a note': 'comment', width: 'property', '12': 'number', pond: 'string' },
  },
  {
    file: 'style.scss',
    language: 'SCSS',
    code: '// a note\n$space: 12px;\n.box {\n  @include round;\n}\n',
    tokens: { 'a note': 'comment', '12': 'number', '@include': 'keyword' },
  },
  {
    file: 'style.less',
    language: 'Less',
    code: '// a note\n@space: 12px;\n.box { width: @space; }\n',
    tokens: { 'a note': 'comment', '12': 'number', width: 'property' },
  },
  {
    file: 'code.js',
    language: 'JavaScript',
    code: "// a note\nconst total = add(42, 'text');\n",
    tokens: { 'a note': 'comment', const: 'keyword', add: 'function', '42': 'number', text: 'string' },
  },
  {
    file: 'code.ts',
    language: 'TypeScript',
    code: "// a note\nexport interface Duck {\n  name: string;\n}\nexport const age = 42;\nexport const kind = 'wild';\n",
    tokens: { 'a note': 'comment', interface: 'keyword', Duck: 'type', string: 'type', '42': 'number', wild: 'string' },
  },
  {
    file: 'view.tsx',
    language: 'TypeScript JSX',
    code: "// a note\nexport const size = 42;\nexport const view = <box title='wild' />;\n",
    tokens: { 'a note': 'comment', const: 'keyword', '42': 'number', box: 'tag', title: 'attribute', wild: 'string' },
  },
  {
    file: 'code.py',
    language: 'Python',
    code: '# a note\ndef greet(name):\n    return "wild" + str(42)\n',
    tokens: { 'a note': 'comment', def: 'keyword', greet: 'function', wild: 'string', '42': 'number' },
  },
  {
    file: 'code.sql',
    language: 'SQL',
    code: "-- a note\nSELECT name FROM ducks WHERE age > 42 AND kind = 'wild';\n",
    tokens: { 'a note': 'comment', SELECT: 'keyword', '42': 'number', wild: 'string' },
  },
  {
    file: 'code.rs',
    language: 'Rust',
    code: '// a note\nfn main() {\n    let age: u32 = 42;\n    println!("wild {}", age);\n}\n',
    tokens: { 'a note': 'comment', fn: 'keyword', main: 'function', u32: 'keyword', '42': 'number', wild: 'string' },
  },
  {
    file: 'code.c',
    language: 'C',
    code: '// a note\n#include <stdio.h>\n\nint main(void) {\n    printf("wild");\n    return 42;\n}\n',
    tokens: { 'a note': 'comment', include: 'keyword', int: 'keyword', main: 'function', wild: 'string', '42': 'number' },
  },
  {
    file: 'code.cpp',
    language: 'C++',
    code: '// a note\nclass Duck {\npublic:\n    int age = 42;\n    const char* kind = "wild";\n};\n',
    tokens: { 'a note': 'comment', class: 'keyword', Duck: 'type', '42': 'number', wild: 'string' },
  },
  {
    file: 'code.cs',
    language: 'C#',
    code: '// a note\nclass Duck {\n    string kind = "wild";\n    int Age() { return 42; }\n}\n',
    tokens: { 'a note': 'comment', class: 'keyword', Duck: 'type', wild: 'string', Age: 'function', '42': 'number' },
  },
  {
    file: 'Code.java',
    language: 'Java',
    code: '// a note\nclass Duck {\n    String kind = "wild";\n    int age() { return 42; }\n}\n',
    tokens: { 'a note': 'comment', class: 'keyword', Duck: 'type', wild: 'string', age: 'function', '42': 'number' },
  },
  {
    file: 'code.php',
    language: 'PHP',
    code: '<?php\n// a note\nfunction greet($name) {\n    return "wild" . 42;\n}\n',
    tokens: { 'a note': 'comment', function: 'keyword', greet: 'function', wild: 'string', '42': 'number' },
  },
  {
    file: 'code.go',
    language: 'Go',
    code: '// a note\npackage pond\n\nfunc greet() int {\n\tprintln("wild")\n\treturn 42\n}\n',
    tokens: { 'a note': 'comment', func: 'keyword', greet: 'function', wild: 'string', '42': 'number' },
  },
  {
    file: 'code.kt',
    language: 'Kotlin',
    code: '// a note\nfun main() {\n    val age = 42\n    println("wild")\n}\n',
    tokens: { 'a note': 'comment', fun: 'keyword', main: 'function', '42': 'number', wild: 'string' },
  },
  {
    file: 'code.swift',
    language: 'Swift',
    code: '// a note\nfunc greet() -> Int {\n    print("wild")\n    return 42\n}\n',
    tokens: { 'a note': 'comment', func: 'keyword', greet: 'function', wild: 'string', '42': 'number' },
  },
  {
    file: 'data.json',
    language: 'JSON',
    code: '{\n  "kind": "wild",\n  "age": 42,\n  "swims": true\n}\n',
    tokens: { kind: 'property', wild: 'string', '42': 'number', true: 'number' },
  },
  {
    file: 'data.xml',
    language: 'XML',
    code: '<!-- a note -->\n<pond depth="wild"><duck /></pond>\n',
    tokens: { 'a note': 'comment', pond: 'tag', depth: 'attribute', wild: 'string' },
  },
  {
    file: 'data.yaml',
    language: 'YAML',
    code: '# a note\nkind: wild\nage: 42\n',
    tokens: { 'a note': 'comment', kind: 'property', wild: 'string', '42': 'number' },
  },
  {
    file: 'data.toml',
    language: 'TOML',
    code: '# a note\nkind = "wild"\nage = 42\n',
    tokens: { 'a note': 'comment', wild: 'string', '42': 'number' },
  },
  {
    file: 'run.sh',
    language: 'Bash',
    code: '# a note\nif [ -f pond ]; then\n  echo "wild"\nfi\n',
    tokens: { 'a note': 'comment', if: 'keyword', wild: 'string' },
  },
];

test('every language has its colours', async ({ ide }) => {
  test.slow();
  const files: Files = Object.fromEntries(SAMPLES.map((sample) => [sample.file, sample.code]));
  await ide.folder(files);
  for (const { file, language, tokens } of SAMPLES) {
    await test.step(language, async () => {
      await ide.openFile(file);
      await expect.soft(ide.status.getByRole('button', { name: language, exact: true })).toBeVisible();
      for (const [text, role] of Object.entries(tokens)) {
        await expect.soft.poll(() => ide.colorOf(text), { message: `${language}: ${text} as ${role}`, timeout: 5000 }).toBe(rgb(role));
      }
    });
  }
});

test('a file can be shown as another language', async ({ ide, page }) => {
  await ide.folder({ 'recipe.duck': 'def greet():\n    return 42\n' });
  await ide.openFile('recipe.duck');
  expect(await ide.colorOf('def')).toBe(rgb('text'));
  await ide.status.getByRole('button', { name: 'Plain text' }).click();
  await page.keyboard.type('pyth');
  await page.keyboard.press('Enter');
  await expect(ide.status.getByRole('button', { name: 'Python' })).toBeVisible();
  await expect.poll(() => ide.colorOf('def')).toBe(rgb('keyword'));
});

test('large files and very long lines stay usable', async ({ ide, page }) => {
  const rows = Array.from({ length: 60_000 }, (_, index) => `const value${index} = ${index}; // row ${index}`);
  await ide.folder({ 'big.js': rows.join('\n'), 'packed.js': `const packed = [${'1,'.repeat(200_000)}1];\n` });
  await ide.openFile('big.js');
  await expect.poll(() => ide.colorOf('const')).toBe(rgb('keyword'));
  await ide.typeAtEnd('\n// the end');
  await ide.expectText('// the end');
  await ide.expectText('const value59999');

  await ide.openFile('packed.js');
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('// in front\n');
  await ide.expectText('// in front');
  await ide.saved();
});
