#!/usr/bin/env node
/*
 * Publish a new NovaPlayer version.
 *
 *   node tools/release.mjs 3.2.0 "First change" "Second change"
 *   node tools/release.mjs patch "Fixed a bug"        (or: minor / major)
 *
 * Updates js/version.js, sw.js, version.json and CHANGELOG.md. Then commit and push:
 * every open NovaPlayer sees "Update available" within a few hours (or at its next start).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = (p) => join(root, p);
const fail = (msg) => { console.error('✗ ' + msg); process.exit(1); };

const [, , target, ...notes] = process.argv;
if (!target || !notes.length) {
  fail('Usage: node tools/release.mjs <version | patch | minor | major> "What changed" ["More changes" ...]');
}

const feed = JSON.parse(readFileSync(file('version.json'), 'utf8'));
const current = feed.version;
const parts = current.split('.').map(Number);
let next = target;
if (target === 'patch') next = `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
else if (target === 'minor') next = `${parts[0]}.${parts[1] + 1}.0`;
else if (target === 'major') next = `${parts[0] + 1}.0.0`;
if (!/^\d+\.\d+\.\d+$/.test(next)) fail(`"${next}" is not a version like 3.2.0`);
const newer = next.split('.').map(Number).some((n, i, a) => a.slice(0, i).every((m, j) => m === parts[j]) && n > parts[i]);
if (!newer) fail(`${next} must be newer than the current version ${current}`);

const d = new Date();
const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// version.json — what running copies compare against
feed.version = next;
feed.date = date;
feed.history = [{ version: next, date, notes }, ...(feed.history || [])];
writeFileSync(file('version.json'), JSON.stringify(feed, null, 2) + '\n');

// js/version.js — the version these files belong to
const vjs = file('js/version.js');
writeFileSync(vjs, readFileSync(vjs, 'utf8').replace(/NOVA_VERSION = '[^']*'/, `NOVA_VERSION = '${next}'`));

// sw.js — a changed service worker is what makes browsers install the update
const sw = file('sw.js');
writeFileSync(sw, readFileSync(sw, 'utf8').replace(/const VERSION = '[^']*'/, `const VERSION = '${next}'`));

// CHANGELOG.md
const cl = file('CHANGELOG.md');
const text = readFileSync(cl, 'utf8');
const entry = `## ${next} — ${date}\n\n${notes.map((n) => '- ' + n).join('\n')}\n\n`;
const at = text.indexOf('## ');
writeFileSync(cl, at >= 0 ? text.slice(0, at) + entry + text.slice(at) : text + '\n' + entry);

console.log(`✓ NovaPlayer ${current} → ${next}`);
console.log('  Next: git commit -am "Release ' + next + '" && git push');
