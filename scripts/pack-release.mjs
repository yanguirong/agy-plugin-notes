import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RELEASE_DIR = path.join(ROOT_DIR, 'release');
const PLUGIN_FOLDER = 'agy-plugin-notes';
const RUNTIME_ITEMS = [
  'plugin.json',
  'mcp_config.json',
  'README.md',
  'LICENSE',
  'assets',
  'skills',
  'dist',
];
const REQUIRED_FILES = [
  'plugin.json',
  'mcp_config.json',
  'dist/mcp-server.mjs',
  'dist/app.html',
];

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function collectRuntimeFiles(baseDir) {
  const collected = [];
  function walk(absPath) {
    const stat = statSync(absPath);
    if (stat.isDirectory()) {
      for (const entry of readdirSync(absPath).sort()) {
        walk(path.join(absPath, entry));
      }
      return;
    }
    if (!stat.isFile()) return;
    const relPath = path.relative(baseDir, absPath).replaceAll('\\', '/');
    collected.push({ relPath, data: readFileSync(absPath) });
  }
  for (const item of RUNTIME_ITEMS) {
    const absItem = path.join(baseDir, item);
    if (!existsSync(absItem)) {
      throw new Error(`Missing release item: ${item}`);
    }
    walk(absItem);
  }
  return collected;
}

/** Build a standard deflated ZIP archive with a single root folder `agy-plugin-notes/`. */
function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { zipPath, data } of entries) {
    const nameBuf = Buffer.from(zipPath, 'utf8');
    const compressed = deflateRawSync(data, { level: 9 });
    const useDeflate = compressed.length < data.length;
    const payload = useDeflate ? compressed : data;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(data);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt32LE(offset, 42);

    localParts.push(localHeader, nameBuf, payload);
    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralDir.length, 12);
  endRecord.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralDir, endRecord]);
}

const pkg = JSON.parse(readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(path.join(ROOT_DIR, 'plugin.json'), 'utf8'));
if (pkg.version !== manifest.version) {
  throw new Error(`Version mismatch: package.json (${pkg.version}) != plugin.json (${manifest.version})`);
}

const files = collectRuntimeFiles(ROOT_DIR);
const relSet = new Set(files.map((f) => f.relPath));
for (const req of REQUIRED_FILES) {
  if (!relSet.has(req)) {
    throw new Error(`Missing required built artifact: ${req} (run "pnpm run build" first)`);
  }
}

const zipEntries = files.map((file) => ({
  zipPath: `${PLUGIN_FOLDER}/${file.relPath}`,
  data: file.data,
}));
const zipBytes = buildZip(zipEntries);
const digest = createHash('sha256').update(zipBytes).digest('hex');

mkdirSync(RELEASE_DIR, { recursive: true });
const zipName = `${PLUGIN_FOLDER}.zip`;
const zipPath = path.join(RELEASE_DIR, zipName);
const shaPath = path.join(RELEASE_DIR, `${zipName}.sha256`);
writeFileSync(zipPath, zipBytes);
writeFileSync(shaPath, `${digest}  ${zipName}\n`, 'utf8');

console.log(
  JSON.stringify({
    version: manifest.version,
    files: zipEntries.length,
    zip: path.relative(ROOT_DIR, zipPath).replaceAll('\\', '/'),
    sizeKiB: Number((zipBytes.length / 1024).toFixed(1)),
    sha256: digest,
  })
);
