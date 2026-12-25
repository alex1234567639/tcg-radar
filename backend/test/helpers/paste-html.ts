import type { PasteToken } from '../../src/core/paste-listings.ts';

const BLOCK = /^(?:div|p|li|ul|ol|h[1-6]|table|tbody|thead|tr|td|th|dl|dt|dd|section|header|footer|aside|main|nav|button|br)$/;

/** A tiny stand-in for the page's DOMParser and pasteTokens: enough for well-formed samples. */
export function html(source: string, edges = true): PasteToken[] {
  const tokens: PasteToken[] = [];
  let struck = false;
  for (const m of source.matchAll(/<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/g)) {
    const [, close, tag = '', attributes = '', text] = m;
    if (text !== undefined) {
      if (text.trim() !== '') tokens.push({ type: struck ? 'struck' : 'text', text });
    } else if (tag === 'a') {
      tokens.push(close ? { type: 'endlink' } : { type: 'link', href: /href="([^"]*)"/.exec(attributes)?.[1] ?? '' });
    } else if (tag === 'img') tokens.push({ type: 'image', alt: /alt="([^"]*)"/.exec(attributes)?.[1] ?? '' });
    else if (tag === 's' || tag === 'del') struck = !close;
    else if (BLOCK.test(tag)) {
      if (!edges) tokens.push({ type: 'break' });
      else tokens.push({ type: 'break', edge: tag === 'br' ? 'point' : close ? 'close' : 'open', ...(/^t[dh]$/.test(tag) ? { cell: true } : null) });
    }
  }
  return tokens;
}
