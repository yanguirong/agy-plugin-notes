import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isLinkOpenModifier,
  isMacPlatform,
  noteLinkExtension,
  resolveEditorLinkTarget,
  sanitizeExternalUrl,
} from '../src/ui/editor/noteRichText.ts';

test('editor-links: sanitizeExternalUrl allows clean http/https and rejects credentials or unsafe schemes', () => {
  assert.equal(sanitizeExternalUrl('https://t.co/axP6Pbg1CT'), 'https://t.co/axP6Pbg1CT');
  assert.equal(sanitizeExternalUrl('  http://localhost:5173/notes?a=1#top  '), 'http://localhost:5173/notes?a=1#top');
  assert.equal(sanitizeExternalUrl('https://user:pass@example.com/secret'), null);
  assert.equal(sanitizeExternalUrl('https://user@example.com'), null);
  assert.equal(sanitizeExternalUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeExternalUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(sanitizeExternalUrl('file:///etc/passwd'), null);
  assert.equal(sanitizeExternalUrl('mailto:test@example.com'), null);
  assert.equal(sanitizeExternalUrl('not a url'), null);
  assert.equal(sanitizeExternalUrl(''), null);
});

test('editor-links: resolveEditorLinkTarget routes http(s) to external and notes-file to file', () => {
  assert.deepEqual(resolveEditorLinkTarget('https://mjj.728.hk/buy/94'), {
    kind: 'external',
    url: 'https://mjj.728.hk/buy/94',
  });
  assert.deepEqual(resolveEditorLinkTarget('http://127.0.0.1:8080/api'), {
    kind: 'external',
    url: 'http://127.0.0.1:8080/api',
  });
  assert.deepEqual(resolveEditorLinkTarget('notes-file:abc123.pdf'), {
    kind: 'file',
    ref: 'notes-file:abc123.pdf',
  });
  assert.equal(resolveEditorLinkTarget('javascript:void(0)'), null);
  assert.equal(resolveEditorLinkTarget('#heading-1'), null);
  assert.equal(resolveEditorLinkTarget(null), null);
});

test('editor-links: modifier detection distinguishes Windows/Linux Ctrl and macOS Cmd', () => {
  assert.equal(isMacPlatform('Win32'), false);
  assert.equal(isMacPlatform('Linux x86_64'), false);
  assert.equal(isMacPlatform('MacIntel'), true);

  assert.equal(isLinkOpenModifier({ ctrlKey: true, metaKey: false }, false), true);
  assert.equal(isLinkOpenModifier({ ctrlKey: false, metaKey: true }, false), false);
  assert.equal(isLinkOpenModifier({ ctrlKey: true, metaKey: false, shiftKey: true }, false), false);
  assert.equal(isLinkOpenModifier({ ctrlKey: true, metaKey: false, altKey: true }, false), false);

  assert.equal(isLinkOpenModifier({ ctrlKey: false, metaKey: true }, true), true);
  assert.equal(isLinkOpenModifier({ ctrlKey: true, metaKey: false }, true), false);
  assert.equal(isLinkOpenModifier({ ctrlKey: false, metaKey: true, shiftKey: true }, true), false);
});

test('editor-links: noteLinkExtension disables Tiptap native openOnClick in favor of sandbox-safe bridge routing', () => {
  const ext = noteLinkExtension();
  assert.equal(ext.options.openOnClick, false);
});
