// ME — a small, safe markdown renderer for notes.
// Supports: **bold**, *italic*, [links](https://...), "- " bullet lists,
// "1. " numbered lists, "# " headings, "- [ ] / - [x]" checkboxes and line breaks.
// Everything is escaped first, so a note can never inject HTML or scripts.
import { esc } from './ui.js';

function inline(s) {
  return s
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (m, text, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
}

export function renderMarkdown(src) {
  const lines = esc(src || '').split('\n');
  const out = [];
  let list = null; // 'ul' | 'ol' | 'check'
  const close = () => { if (list) { out.push(list === 'ol' ? '</ol>' : '</ul>'); list = null; } };
  for (const raw of lines) {
    const line = raw.trimEnd();
    let m;
    if ((m = line.match(/^\s*[-*] \[( |x|X)\] (.*)$/))) {
      if (list !== 'check') { close(); out.push('<ul class="md-list md-checks">'); list = 'check'; }
      out.push(`<li class="${m[1] === ' ' ? '' : 'done'}"><span class="md-box" aria-hidden="true">${m[1] === ' ' ? '' : '✓'}</span>${inline(m[2])}</li>`);
    } else if ((m = line.match(/^\s*[-*] (.*)$/))) {
      if (list !== 'ul') { close(); out.push('<ul class="md-list">'); list = 'ul'; }
      out.push(`<li>${inline(m[1])}</li>`);
    } else if ((m = line.match(/^\s*\d+[.)] (.*)$/))) {
      if (list !== 'ol') { close(); out.push('<ol class="md-list">'); list = 'ol'; }
      out.push(`<li>${inline(m[1])}</li>`);
    } else if ((m = line.match(/^#{1,3} (.*)$/))) {
      close(); out.push(`<p class="md-h">${inline(m[1])}</p>`);
    } else if (!line.trim()) {
      close(); out.push('<div class="md-gap"></div>');
    } else {
      close(); out.push(`<p>${inline(line)}</p>`);
    }
  }
  close();
  return out.join('');
}

/** Plain-text version for search and previews. */
export function plainText(src) {
  return String(src || '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*#>`]/g, '').replace(/^\s*[-*] (\[[ xX]\] )?/gm, '');
}
