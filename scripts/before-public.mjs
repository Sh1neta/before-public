#!/usr/bin/env node
// Looks through a git project for things that should not become public. Reads only, changes nothing.
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';

const KEYS = [
  ['private key', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----/g],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/g],
  ['Anthropic or OpenAI key', /\bsk-[A-Za-z0-9_-]{32,}/g],
  ['AWS access key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ['Google API key', /\bAIza[A-Za-z0-9_-]{35}/g],
  ['Slack token', /\bxox[abeoprs]-[A-Za-z0-9-]{20,}/g],
  ['Hugging Face token', /\bhf_[A-Za-z0-9]{30,}/g],
  ['npm token', /\bnpm_[A-Za-z0-9]{36}/g],
  ['Stripe live key', /\b[rs]k_live_[A-Za-z0-9]{20,}/g],
  ['npm login token', /(?<=_authToken=)(?!npm_)[\w.+\/=-]{8,}/g],
];
const SECRET_FILES = /^(?:\.env(?:\..+)?|\.pypirc|\.netrc|id_(?:rsa|dsa|ecdsa|ed25519)|credentials\.json|.+\.(?:pem|p12|pfx|keystore|jks))$/i;
const TEMPLATE_FILES = /\.(?:example|sample|template|dist)$/i;
// Also /c/Users (Git Bash) and /mnt/c/Users (WSL).
const HOME = /(?<![\p{L}\p{N}_.-])(?:[A-Za-z]:|(?:\/mnt)?\/[a-z])?[\\/]{1,2}(?:Users|home)[\\/]{1,2}([\p{L}\p{N}_.-]+(?: [\p{L}\p{N}_.-]+(?=[\\/]))?)/gu;
const NOT_A_PERSON = /^(?:you|your.?name|user|user.?name|name|me|runner|public|default|shared|example|node|app|ubuntu|vscode|\.+)$/i;
const EMAIL = /(?<![\w.+-])[\w.+-]{1,64}@(?:[\w-]{1,63}\.)+[A-Za-z]{2,24}\b/g;
const HARMLESS_EMAIL = /@(?:[\w-]+\.)*(?:example\.(?:com|org|net)|noreply\.github\.com)$|@[\w.-]+\.(?:test|example|invalid|png|jpe?g|webp|svg|gif)$|^(?:git|noreply|no-reply)@/i;
const BIG = 50 * 1024 * 1024;

const mask = (key) => `${key.slice(0, 4)}...${key.slice(-2)}`;
const maskEmail = (mail) => mail[0] + '...' + mail.slice(mail.indexOf('@'));
/** File names and links can hold a key too. */
const hideKeys = (text) => KEYS.reduce((t, [, pattern]) => t.replace(pattern, mask), text);

/** Findings in one line of text. `id` is the secret itself, to tell two apart. Never print it. */
export function scanLine(line) {
  const found = [];
  for (const [kind, pattern] of KEYS) {
    for (const [key] of line.matchAll(pattern)) {
      found.push({ level: 'stop', id: key, text: kind === 'private key' ? kind : `${kind} (${mask(key)})` });
    }
  }
  for (const [path, name] of line.matchAll(HOME)) {
    if (!NOT_A_PERSON.test(name)) found.push({ level: 'look', id: path, text: 'path with a user name' });
  }
  for (const [mail] of line.matchAll(EMAIL)) {
    if (!HARMLESS_EMAIL.test(mail)) found.push({ level: 'look', id: mail, text: `e-mail address ${maskEmail(mail)}` });
  }
  return found;
}

/** Links in a README that point to something that is not published. Exact spelling counts, as on GitHub. */
export function deadLinks(markdown, readme, files) {
  const published = new Set(['.']);
  for (let path of files) for (; path !== '.'; path = posix.dirname(path)) published.add(path);
  const text = markdown.replace(/^[ \t]*(```|~~~)[\s\S]*?^[ \t]*\1/gm, '').replace(/`[^`\n]*`/g, '');
  const links = [
    /\]\(\s*<([^>\n]+)>/g,
    /\]\(\s*((?:[^\s<>()]|\([^\s()]*\))+)/g,
    /^ {0,3}\[[^\]^\n][^\]\n]*\]:\s*<?([^\s>]+)/gm,
    /\b(?:src|href)=["']([^"'\n]+)["']/g,
  ].flatMap((pattern) => [...text.matchAll(pattern)].map((m) => m[1]));
  return [...new Set(links)].filter((link) => {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(link)) return false;
    let path = link.replace(/[?#].*$/, '');
    try { path = decodeURIComponent(path); } catch { /* a bare % sign: use the text as it is */ }
    // GitHub reads a leading slash as the project folder, and ../../issues as a page of the repository.
    const full = posix.normalize(path.startsWith('/') ? `.${path}` : posix.join(posix.dirname(readme), path)).replace(/(?<=.)\/$/, '');
    return !full.startsWith('..') && !published.has(full);
  });
}

/** The text of a file, or null for a picture, a program or another binary file. */
function readText(path) {
  const content = readFileSync(path);
  const mark = content.subarray(0, 2).toString('hex');
  if (mark === 'fffe') return content.toString('utf16le');
  if (mark === 'feff') return content.subarray(0, content.length & ~1).swap16().toString('utf16le');
  return content.subarray(0, 8000).includes(0) ? null : content.toString('utf8');
}

const GIT = ['-c', 'core.quotePath=false', '-c', 'log.showRoot=true'];
function git(root, ...args) {
  const run = spawnSync('git', [...GIT, ...args], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 30 });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(run.stderr.trim());
  return run.stdout;
}

/** Read the output of git line by line, so that the size of the history does not matter. */
async function* gitLines(root, ...args) {
  const child = spawn('git', [...GIT, ...args], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(child, 'close');
  closed.catch(() => {}); // a failed start is reported below, when it is awaited
  let problem = '';
  child.stderr.on('data', (data) => { problem += data; });
  let rest = '';
  for await (const chunk of child.stdout.setEncoding('utf8')) {
    if (!chunk.includes('\n')) { rest += chunk; continue; }
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    yield* lines;
  }
  if (rest) yield rest;
  const [code] = await closed;
  if (code !== 0) throw new Error(problem.trim());
}

/** Scan added lines, and the message in front of each commit. */
async function scanPatch(lines, place, add) {
  let commit = '';
  let file = '';
  let part = 'message';
  for await (const line of lines) {
    if (line.startsWith('\x01')) { commit = line.slice(1); part = 'message'; }
    else if (line.startsWith('diff --git ')) part = 'head';
    else if (part === 'head' && line.startsWith('+++ ')) file = line.slice(4).replace(/^b\//, '').trim();
    else if (part !== 'message' && line.startsWith('@@')) part = 'lines';
    else if (part === 'message' || (part === 'lines' && line.startsWith('+'))) {
      const text = part === 'message' ? line : line.slice(1);
      // In binary data an address is mostly chance, but a key is still a key.
      const binary = /[\0\uFFFD]/.test(text);
      for (const f of scanLine(text.replaceAll('\0', ''))) {
        if (!binary || f.level === 'stop') add(f, part === 'message' ? '' : file, place(commit, part, file));
      }
    }
  }
}

export async function check(start) {
  const root = resolve(git(start, 'rev-parse', '--show-toplevel').trim());
  const findings = new Map();
  const add = (level, place, text, id = '') => {
    const line = `${hideKeys(place)}: ${hideKeys(text)}`;
    findings.set(`${line} ${id}`, { level, text: line });
  };

  const files = [...new Set(git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean))];
  const isSecretFile = (file) => SECRET_FILES.test(posix.basename(file)) && !TEMPLATE_FILES.test(file);
  const current = new Set();
  for (const file of files) {
    const path = join(root, file);
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (info?.isDirectory()) add('look', file, 'another git project inside this one. Check it on its own');
    if (!info?.isFile()) continue;
    if (isSecretFile(file)) add('stop', file, 'file that usually holds secrets');
    for (const f of scanLine(file)) if (f.level === 'stop') add('stop', 'file name', f.text, f.id);
    if (info.size > BIG) { add('look', file, `${Math.round(info.size / 1048576)} MB, GitHub refuses files over 100 MB. Content not checked`); continue; }
    const text = readText(path);
    if (text === null) continue;
    text.split('\n').forEach((line, i) => {
      for (const f of scanLine(line)) { add(f.level, `${file}:${i + 1}`, f.text, f.id); current.add(`${file} ${f.id}`); }
    });
    if (/^readme[^/]*\.md$/i.test(posix.basename(file))) {
      for (const link of deadLinks(text, file, files)) add('look', file, `link to a missing file: ${link}`);
    }
  }

  const top = files.filter((f) => !f.includes('/'));
  if (!top.some((f) => /^readme(\.|$)/i.test(f))) add('look', 'project', 'no README');
  if (!top.some((f) => /^(licen[cs]e|copying|unlicense)/i.test(f))) add('look', 'project', 'no LICENSE, so nobody may reuse the code');

  // What is still in the files is already listed with its line number.
  const addOld = (f, file, place) => { if (!current.has(`${file} ${f.id}`)) add(f.level, place, f.text, f.id); };
  const PATCH = ['-p', '-U0', '--text', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/'];
  await scanPatch(gitLines(root, 'diff', '--cached', ...PATCH), (commit, part, file) => `${file} (staged for the next commit)`, addOld);

  let commits = 0;
  if (git(root, 'rev-list', '--all', '--max-count=1').trim()) {
    commits = Number(git(root, 'rev-list', '--all', '--count'));
    for (const mail of new Set(git(root, 'log', '--all', '--format=%ae%n%ce').split('\n').filter(Boolean))) {
      if (!HARMLESS_EMAIL.test(mail)) add('look', 'commit author', `e-mail address ${maskEmail(mail)}`);
    }
    for (const file of new Set(git(root, 'log', '--all', '-z', '--name-only', '--no-renames', '--format=').split('\0').map((f) => f.trim()))) {
      if (file && isSecretFile(file) && !files.includes(file)) add('stop', `${file} in an old commit`, 'file that usually holds secrets');
    }
    await scanPatch(gitLines(root, 'log', '--all', ...PATCH, '--format=%x01%h%n%B'),
      (commit, part, file) => (part === 'message' ? `message of commit ${commit}` : `${file} in commit ${commit}`), addOld);
    for (const line of git(root, 'for-each-ref', '--format=%(contents)', 'refs/tags').split('\n')) {
      for (const f of scanLine(line)) add(f.level, 'tag message', f.text, f.id);
    }
  }
  return { files: files.length, commits, findings: [...findings.values()] };
}

export function format({ files, commits, findings }) {
  const lines = [`before-public: ${files} files and ${commits} commits checked`, ''];
  const sections = [['stop', 'STOP, never publish these:'], ['look', 'LOOK, decide for each one:']];
  for (const [level, title] of sections) {
    const hits = findings.filter((f) => f.level === level);
    if (hits.length) lines.push(title, ...hits.map((f) => `  - ${f.text}`), '');
  }
  if (!findings.length) lines.push('Nothing found.', '');
  if (findings.some((f) => f.level === 'stop' && / in commit | of commit |in an old commit|^tag /.test(f.text))) {
    lines.push('A key in an old commit stays public after you delete it from the file. Replace the key first.', '');
  }
  return lines.join('\n').trimEnd();
}

// realpath, because the plugin folder can be a link.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(import.meta.filename)) {
  try {
    const result = await check(resolve(process.argv[2] ?? '.'));
    console.log(format(result));
    process.exitCode = result.findings.length ? 1 : 0;
  } catch (error) {
    console.error(`before-public: could not check this folder. ${error.message}`);
    process.exitCode = 2;
  }
}
