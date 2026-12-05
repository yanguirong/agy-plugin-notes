/**
 * Resolves the clipboard text for a sticky note.
 *
 * Returns the raw Markdown body verbatim when non-empty so prompt templates and
 * code snippets paste without unwanted title prefixes; falls back to the title
 * for title-only memos.
 */
export function resolveNoteCopyText(note: { title?: string | null; text?: string | null }): string {
  const body = typeof note.text === 'string' ? note.text : '';
  if (body.trim().length > 0) return body;
  const title = typeof note.title === 'string' ? note.title.trim() : '';
  return title;
}

function legacyCopy(text: string): boolean {
  if (typeof document === 'undefined' || !document.body) return false;
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;inset-block-start:0;inset-inline-start:0;opacity:0;pointer-events:none';
  document.body.append(field);
  field.select();
  field.setSelectionRange(0, text.length);
  try {
    return typeof document.execCommand === 'function' && document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    previousFocus?.focus({ preventScroll: true });
  }
}

/**
 * Copies text using the Async Clipboard API, falling back to `execCommand('copy')`
 * when running inside a sandboxed iframe without `clipboard-write` permission.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy inside restricted host iframes.
    }
  }
  return legacyCopy(text);
}
