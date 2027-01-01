import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { deadLinks, scanLine } from '../scripts/before-public.mjs';

// Put together here, so that this file does not look like a leak itself.
const TOKEN = 'gh' + 'p_' + 'a1B2'.repeat(9);
const OTHER = 'gh' + 'p_' + 'c3D4'.repeat(9);
const MAIL = ['jo.doe', 'mail.de'].join('@');
const HOME = ['C:', 'Users', 'JoDoe', 'x'].join('\\');
const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'before-public.mjs');
const texts = (line) => scanLine(line).map((f) => f.text);

function project(t, files, mail = 'jo@users.noreply.github.com') {
  const root = mkdtempSync(join(tmpdir(), 'before public ü '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => assert.equal(spawnSync('git', args, { cwd: root }).status, 0, args.join(' '));
  const write = (more) => { for (const [name, text] of Object.entries(more)) { mkdirSync(dirname(join(root, name)), { recursive: true }); writeFileSync(join(root, name), text); } };
  const commit = (message = 'x') => { git('add', '-A'); git('commit', '-q', '--allow-empty', '-m', message); };
  git('init', '-q');
  for (const [key, value] of [['user.name', 'Jo'], ['user.email', mail], ['commit.gpgsign', 'false'], ['tag.gpgsign', 'false']]) git('config', key, value);
  write(files);
  const run = (cwd = root) => spawnSync(process.execPath, [SCRIPT], { cwd, encoding: 'utf8' });
  return { root, git, write, commit, run };
}
const CLEAN = { 'README.md': '# Hi\n', LICENSE: 'MIT' };

test('a clean project passes, with and without commits', (t) => {
  const p = project(t, CLEAN);
  assert.equal(p.run().status, 0);
  p.commit();
  const { status, stdout } = p.run();
  assert.equal(status, 0);
  assert.match(stdout, /2 files and 1 commits checked[\s\S]*Nothing found/);
});

test('a key is found and never printed', (t) => {
  const p = project(t, { ...CLEAN, 'src/a.js': `\nconst t = "${TOKEN}"` });
  const { status, stdout } = p.run();
  assert.equal(status, 1);
  assert.match(stdout, /STOP[\s\S]*src\/a\.js:2: GitHub token/);
  assert.ok(!stdout.includes(TOKEN));
});

test('a deleted key is still found in the history', (t) => {
  const p = project(t, { ...CLEAN, 'a.txt': TOKEN });
  p.commit();
  p.write({ 'a.txt': 'gone' });
  p.commit();
  assert.match(p.run().stdout, /a\.txt in commit \w+: GitHub token[\s\S]*Replace the key first/);
});

test('every way a key can hide in the history', (t) => {
  const hides = {
    'deleted secret file': [(p) => { p.write({ 'x/.env': 'A=1' }); p.commit(); p.git('rm', '-q', 'x/.env'); p.commit(); }, /x\/\.env in an old commit: file that usually/],
    'commit message': [(p) => { p.commit(`oops ${TOKEN}`); }, /message of commit \w+: GitHub token/],
    'tag message': [(p) => { p.commit(); p.git('tag', '-a', 'v1', '-m', TOKEN); }, /tag message: GitHub token/],
    'file without diff': [(p) => { p.write({ '.gitattributes': '*.lock -diff', 'a.lock': TOKEN }); p.commit(); p.write({ 'a.lock': '' }); p.commit(); }, /a\.lock in commit/],
    'first commit': [(p) => { p.git('config', 'log.showRoot', 'false'); p.write({ 'a.txt': TOKEN }); p.commit(); p.write({ 'a.txt': '' }); p.commit(); }, /a\.txt in commit/],
    'replaced by another key': [(p) => { p.write({ 'a.txt': TOKEN }); p.commit(); p.write({ 'a.txt': OTHER }); p.commit(); }, /a\.txt:1: GitHub token[\s\S]*a\.txt in commit/],
    'only staged': [(p) => { p.write({ 'a.txt': TOKEN }); p.git('add', '-A'); p.write({ 'a.txt': '' }); }, /a\.txt \(staged for the next commit\): GitHub token/],
  };
  for (const [name, [hide, expected]] of Object.entries(hides)) {
    const p = project(t, CLEAN);
    hide(p);
    const { stdout } = p.run();
    assert.match(stdout, expected, name);
    assert.ok(!stdout.includes(TOKEN) && !stdout.includes(OTHER), name);
  }
});

test('UTF-16 files, keys in file names, two keys on one line', (t) => {
  const p = project(t, { ...CLEAN, 'w.txt': Buffer.from('\uFEFF' + TOKEN, 'utf16le'), [`${OTHER}.txt`]: 'x', 'two.txt': `${TOKEN} ${OTHER}` });
  const { stdout } = p.run();
  assert.match(stdout, /w\.txt:1: GitHub token/);
  assert.match(stdout, /file name: GitHub token/);
  assert.equal(stdout.match(/two\.txt:1/g).length, 2);
  assert.ok(!stdout.includes(OTHER));
});

test('the script also works when its folder is a link', (t) => {
  const p = project(t, { ...CLEAN, 'a.txt': TOKEN });
  const link = join(mkdtempSync(join(tmpdir(), 'link-')), 'scripts');
  symlinkSync(dirname(SCRIPT), link, 'junction');
  t.after(() => rmSync(dirname(link), { recursive: true, force: true }));
  assert.equal(spawnSync(process.execPath, [join(link, 'before-public.mjs'), p.root]).status, 1);
});

test('a key that is still there is listed once', (t) => {
  const p = project(t, { ...CLEAN, 'a.txt': TOKEN });
  p.commit();
  assert.equal(p.run().stdout.match(/GitHub token/g).length, 1);
});

test('private commit address, missing files, secret files', (t) => {
  const p = project(t, { '.env': 'A=1', '.env.example': 'A=' }, MAIL);
  p.commit();
  const { stdout } = p.run();
  for (const part of [/commit author: e-mail address j\.\.\.@mail\.de/, /no README/, /no LICENSE/, /\.env: file that usually/]) assert.match(stdout, part);
  assert.doesNotMatch(stdout, /\.env\.example/);
});

test('ignored files are skipped, subfolders check the whole project', (t) => {
  const p = project(t, { ...CLEAN, '.gitignore': 'private/\n', 'private/k.txt': TOKEN, 'sub/ä.txt': MAIL });
  const { stdout } = p.run(join(p.root, 'sub'));
  assert.match(stdout, /sub\/ä\.txt:1: e-mail address/);
  assert.doesNotMatch(stdout, /STOP/);
});

test('a folder without git ends with code 2', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'no-git-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(spawnSync(process.execPath, [SCRIPT, root], { encoding: 'utf8' }).status, 2);
});

test('npm login tokens, but not variables', () => {
  const kinds = (value) => scanLine('//registry.example/:_auth' + `Token=${value}`).map((f) => f.text);
  assert.deepEqual(kinds('0a1b2c3d-' + 'ffff-4444'), ['npm login token (0a1b...44)']);
  assert.deepEqual(kinds('${NPM_TOKEN}'), []);
});

test('home folders and mail addresses', () => {
  for (const line of [HOME, HOME.replaceAll('\\', '\\\\'), HOME.replaceAll('\\', '/'), '/home/' + 'jodoe/x', '"/Users/' + 'jodoe"', 'file:///home/' + 'jodoe/x', '/c/Users/' + 'jodoe', '/mnt/c/Users/' + 'jodoe/x', 'C:/Users/' + 'Ümit/x']) {
    assert.deepEqual(texts(line), ['path with a user name'], line);
  }
  for (const line of ['C:\\Users\\you\\x', '/home/user/x', '/home/<name>/x', 'https://a.de/home/news', 'a@example.com', 'git@github.com:a/b.git', 'icon@2x.png', 'npm i pkg@1.2.3', '@Users/x']) {
    assert.deepEqual(texts(line), [], line);
  }
});

test('dead links in a README', () => {
  const files = ['README.md', 'docs/shot.png', 'docs/a_(b).md', 'sub/README.md'];
  const readme = `[a](docs/shot.png#x) [b](docs) [c](docs/a_(b).md) [d](https://x.y/z) [e](#top) [f](../../issues) \`[g](code.md)\`
  \`\`\`
  [h](block.md)
  \`\`\`
![i](docs/no.png "t") ![j](Docs/Shot.PNG) <img src='gone.png'> [k](<my file.md>)
[^1]: a note
[ref]: nope.md`;
  assert.deepEqual(deadLinks(readme, 'README.md', files).sort(), ['Docs/Shot.PNG', 'docs/no.png', 'gone.png', 'my file.md', 'nope.md']);
  assert.deepEqual(deadLinks('[a](../docs/shot.png) [b](/docs/) [c](docs/shot.png)', 'sub/README.md', files), ['docs/shot.png']);
});
