import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildReleaseNotes,
  extractChangelogSection,
  parseRepoSlug,
} from '../scripts/release-notes.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('release-notes: extracts matching version section and rejects missing ones', () => {
  const sample = [
    '# Changelog',
    '',
    '## 0.2.0 - 2026-12-01',
    '',
    '### 新功能',
    '- Added feature X',
    '',
    '## 0.1.1 - 2026-11-28',
    '',
    '### 修复',
    '- Fixed bug Y',
  ].join('\n');

  assert.equal(extractChangelogSection(sample, '0.2.0'), '### 新功能\n- Added feature X');
  assert.equal(extractChangelogSection(sample, '0.1.1'), '### 修复\n- Fixed bug Y');
  assert.throws(() => extractChangelogSection(sample, '9.9.9'), /Missing changelog section/);
});

test('release-notes: builds user-facing markdown with download link without extra disclaimer', () => {
  const notes = buildReleaseNotes({
    version: '0.1.1',
    repository: 'yanguirong/agy-plugin-notes',
    changelogBody: '### 改进\n\n- 更清晰的发版说明。',
  });

  assert.match(
    notes,
    /https:\/\/github\.com\/yanguirong\/agy-plugin-notes\/releases\/download\/v0\.1\.1\/agy-plugin-notes\.zip/,
  );
  assert.doesNotMatch(notes, /均非插件安装包/);
  assert.doesNotMatch(notes, /给仓库点个 Star/);
  assert.match(notes, /### 改进/);
});

test('release-notes: parses GitHub repo slug and validates current CHANGELOG entry', () => {
  assert.equal(
    parseRepoSlug('https://github.com/yanguirong/agy-plugin-notes.git'),
    'yanguirong/agy-plugin-notes',
  );

  const pkg = JSON.parse(readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const manifest = JSON.parse(readFileSync(path.join(ROOT_DIR, 'plugin.json'), 'utf8'));
  const changelog = readFileSync(path.join(ROOT_DIR, 'CHANGELOG.md'), 'utf8');

  assert.equal(pkg.version, manifest.version);
  const body = extractChangelogSection(changelog, pkg.version);
  assert.ok(body.length > 0);
});
