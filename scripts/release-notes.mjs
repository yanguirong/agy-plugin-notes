import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Parse `owner/repo` from a GitHub repository URL. */
export function parseRepoSlug(repoUrl) {
  if (!repoUrl || typeof repoUrl !== 'string') return '';
  const match = repoUrl.trim().match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?\/?$/i);
  return match ? match[1] : '';
}

/** Extract the markdown body for a specific version heading from CHANGELOG.md. */
export function extractChangelogSection(markdown, version) {
  if (!version || typeof version !== 'string') {
    throw new Error('Version is required to extract changelog section');
  }
  const normalized = markdown.replace(/\r\n/g, '\n');
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const headingRe = new RegExp(`^##\\s+\\[?v?${escaped}\\]?(?:\\s|$|[-·(])`, 'm');
  const match = headingRe.exec(normalized);
  if (!match) {
    throw new Error(`Missing changelog section for version ${version} in CHANGELOG.md`);
  }

  const afterHeadingIdx = normalized.indexOf('\n', match.index);
  if (afterHeadingIdx === -1) {
    throw new Error(`Empty changelog section for version ${version} in CHANGELOG.md`);
  }

  const rest = normalized.slice(afterHeadingIdx + 1);
  const nextHeadingMatch = /^##\s+/m.exec(rest);
  const section = (nextHeadingMatch ? rest.slice(0, nextHeadingMatch.index) : rest).trim();
  if (!section) {
    throw new Error(`Empty changelog section for version ${version} in CHANGELOG.md`);
  }
  return section;
}

/** Assemble user-facing GitHub Release notes from header template and changelog section. */
export function buildReleaseNotes({ version, repository, changelogBody }) {
  if (!version) throw new Error('Missing version for release notes');
  if (!repository) throw new Error('Missing GitHub repository slug (owner/name)');
  if (!changelogBody || !changelogBody.trim()) {
    throw new Error('Changelog body cannot be empty');
  }

  const tag = version.startsWith('v') ? version : `v${version}`;
  const zipUrl = `https://github.com/${repository}/releases/download/${tag}/agy-plugin-notes.zip`;
  const repoUrl = `https://github.com/${repository}`;

  return [
    `**插件安装：只需下载 [\`agy-plugin-notes.zip\`](${zipUrl})，解压至 \`~/.gemini/config/plugins/\` 即可使用。**`,
    '',
    '`agy-plugin-notes.zip.sha256` 仅用于文件完整性校验，GitHub 自动生成的 `Source code (zip / tar.gz)` 是源码归档，**均非插件安装包**，普通用户无需下载。',
    '',
    `⭐ 喜欢这款插件的话，欢迎[给仓库点个 Star](${repoUrl}) 支持一下！`,
    '',
    changelogBody.trim(),
    '',
    '---',
    '',
  ].join('\n');
}

function main() {
  const pkg = JSON.parse(readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const manifest = JSON.parse(readFileSync(path.join(ROOT_DIR, 'plugin.json'), 'utf8'));
  if (pkg.version !== manifest.version) {
    throw new Error(`Version mismatch: package.json (${pkg.version}) != plugin.json (${manifest.version})`);
  }

  const refName = process.env.GITHUB_REF_NAME?.trim();
  if (refName && refName.startsWith('v') && refName.slice(1) !== pkg.version) {
    throw new Error(`Tag mismatch: GITHUB_REF_NAME (${refName}) != package.json (${pkg.version})`);
  }

  const repository =
    process.env.GITHUB_REPOSITORY?.trim() || parseRepoSlug(pkg.repository?.url || manifest.repository?.url);
  const changelog = readFileSync(path.join(ROOT_DIR, 'CHANGELOG.md'), 'utf8');
  const changelogBody = extractChangelogSection(changelog, pkg.version);
  const notes = buildReleaseNotes({ version: pkg.version, repository, changelogBody });

  const releaseDir = path.join(ROOT_DIR, 'release');
  mkdirSync(releaseDir, { recursive: true });
  const outputPath = path.join(releaseDir, 'RELEASE_NOTES.md');
  writeFileSync(outputPath, notes, 'utf8');

  console.log(
    JSON.stringify({
      version: pkg.version,
      repository,
      output: path.relative(ROOT_DIR, outputPath).replaceAll('\\', '/'),
      bytes: Buffer.byteLength(notes, 'utf8'),
    }),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
