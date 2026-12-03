import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';

export interface CodeLanguageOption {
  value: string;
  label: string;
}

export const CODE_LANGUAGES: readonly CodeLanguageOption[] = [
  { value: '', label: '无语言' },
  { value: 'html', label: 'HTML' },
  { value: 'js', label: 'JavaScript' },
  { value: 'ts', label: 'TypeScript' },
  { value: 'jsx', label: 'React (JSX)' },
  { value: 'tsx', label: 'React (TSX)' },
  { value: 'vue', label: 'Vue' },
  { value: 'css', label: 'CSS' },
  { value: 'bash', label: 'Shell / Bash' },
  { value: 'ps', label: 'PowerShell' },
  { value: 'bat', label: '批处理 (BAT/CMD)' },
  { value: 'python', label: 'Python' },
  { value: 'json', label: 'JSON' },
  { value: 'yaml', label: 'YAML' },
  { value: 'sql', label: 'SQL' },
  { value: 'xml', label: 'XML' },
  { value: 'markdown', label: 'Markdown' },
  { value: 'diff', label: 'Diff' },
  { value: 'ini', label: 'INI / 配置' },
];

const MERGEABLE_BLOCKS = new Set(['paragraph', 'codeBlock']);

function hasOnlyInlineText(node: PMNode): boolean {
  let ok = true;
  node.descendants((child) => {
    if (child.isText || child.type.name === 'hardBreak') return true;
    if (child.isLeaf) ok = false;
    return !child.isLeaf;
  });
  return ok;
}

function commonLanguage(nodes: PMNode[]): string | null {
  const langs = new Set<string>();
  for (const n of nodes) {
    const lang = n.attrs?.language;
    if (typeof lang === 'string' && lang !== '') langs.add(lang);
  }
  return langs.size === 1 ? [...langs][0] : null;
}

export interface CodeBlockMerge {
  text: string;
  language: string | null;
}

/**
 * Checks whether top-level blocks in `[from, to)` (>= 2 paragraph/codeBlock nodes)
 * can be merged into one single code block.
 */
export function codeBlockMerge(doc: PMNode, from: number, to: number): CodeBlockMerge | null {
  const nodes: PMNode[] = [];
  doc.forEach((node, pos) => {
    if (pos >= from && pos + node.nodeSize <= to) nodes.push(node);
  });
  if (nodes.length < 2 || !nodes.every((n) => MERGEABLE_BLOCKS.has(n.type.name) && hasOnlyInlineText(n))) {
    return null;
  }
  return {
    text: doc.textBetween(from, to, '\n', '\n'),
    language: commonLanguage(nodes),
  };
}

/**
 * Merges multi-paragraph selections into a single code block; otherwise delegates to Tiptap's toggleCodeBlock.
 */
export function toggleNoteCodeBlock(editor: Editor): void {
  const { state } = editor;
  const { empty, $from, $to } = state.selection;
  const merge = !empty && $from.depth > 0 && $to.depth > 0 ? codeBlockMerge(state.doc, $from.before(1), $to.after(1)) : null;
  if (!merge) {
    editor.chain().focus().toggleCodeBlock().run();
    return;
  }
  editor
    .chain()
    .focus()
    .insertContentAt(
      { from: $from.before(1), to: $to.after(1) },
      {
        type: 'codeBlock',
        attrs: { language: merge.language },
        content: merge.text === '' ? [] : [{ type: 'text', text: merge.text }],
      },
    )
    .run();
}
