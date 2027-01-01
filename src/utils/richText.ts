import { descriptionText } from './descriptionText';

// Product descriptions stay plain text in the database, one line per paragraph, with a few marks:
// "## " title, "### " subtitle, "- " list item, **bold** and [text](address). Old descriptions have
// no marks and read exactly as before. HTML is never stored, so nothing typed there can run as code.
export const MAX_DESCRIPTION_LENGTH = 10000;

export interface RichSpan { text: string; bold?: boolean; href?: string }
export interface RichLine { type: 'title' | 'subtitle' | 'bullet' | 'text'; spans: RichSpan[] }

const MARKS = { title: '## ', subtitle: '### ', bullet: '- ', text: '' } as const;
const TAGS = { title: 'h2', subtitle: 'h3', bullet: 'li', text: 'p' } as const;

/** A link address that is safe to open, or null. "example.com" becomes "https://example.com". */
export function safeHref(input: string): string | null {
  const value = input.trim();
  if (!value || value.startsWith('//') || /[\s\\<>"]/.test(value)) return null;
  const encode = (url: string) => url.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\*/g, '%2A');
  if (/^\/(?!\/)/.test(value) || /^(mailto:[^@]+@[^@]+|tel:\+?[\d-]+)$/i.test(value)) return encode(value);
  const url = /^https?:\/\//i.test(value) ? value : /^[a-z][a-z\d+.-]*:(?!\d)/i.test(value) ? '' : `https://${value}`;
  try {
    return new URL(url).hostname.includes('.') ? encode(url) : null;
  } catch {
    return null;
  }
}

function parseSpans(line: string): RichSpan[] {
  const spans: RichSpan[] = [];
  const add = (text: string, bold: boolean) => {
    let last = 0;
    for (const match of text.matchAll(/\[([^\[\]]+)\]\(([^()\s]+)\)/g)) {
      const href = safeHref(match[2]);
      if (!href) continue;
      if (match.index > last) spans.push({ text: text.slice(last, match.index), bold });
      spans.push({ text: match[1], bold, href });
      last = match.index + match[0].length;
    }
    if (last < text.length) spans.push({ text: text.slice(last), bold });
  };
  let last = 0;
  for (const match of line.matchAll(/\*\*(.+?)\*\*/g)) {
    add(line.slice(last, match.index), false);
    add(match[1], true);
    last = match.index + match[0].length;
  }
  add(line.slice(last), false);
  return spans;
}

export function parseRichText(source: string | undefined): RichLine[] {
  const text = descriptionText(source);
  if (!text) return [];
  return text.split('\n').map(line => {
    const type = line.startsWith('### ') ? 'subtitle' : line.startsWith('## ') ? 'title' : line.startsWith('- ') ? 'bullet' : 'text';
    return { type, spans: parseSpans(line.slice(MARKS[type].length)) };
  });
}

/** The words alone, for search engines and link previews. */
export const plainDescription = (source: string | undefined) =>
  parseRichText(source).map(line => line.spans.map(span => span.text).join('')).join('\n');

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const spansToHtml = (spans: RichSpan[]) => spans.map(({ text, bold, href }) => {
  const inner = href ? `<a href="${escapeHtml(href)}">${escapeHtml(text)}</a>` : escapeHtml(text);
  return bold ? `<b>${inner}</b>` : inner;
}).join('');

/** What the editor box is filled with. Everything is escaped. */
export function richTextToHtml(source: string | undefined): string {
  return parseRichText(source)
    .map(({ type, spans }) => `<${TAGS[type]}>${spansToHtml(spans) || '<br>'}</${TAGS[type]}>`).join('')
    .replace(/(?:<li>.*?<\/li>)+/g, list => `<ul>${list}</ul>`);
}

const BLOCKS = /^(P|DIV|H[1-6]|LI|UL|OL|BLOCKQUOTE|PRE|TABLE|TBODY|TR|SECTION|ARTICLE|HEADER|FOOTER)$/;

/** Reads the editor box (or pasted content, where bold may be written as a style) back into the stored text. */
export function domToRichText(root: Node, pasted = false): string {
  const lines: string[] = [];
  let current: RichSpan[] = [];
  let type: RichLine['type'] = 'text';

  const flush = () => {
    // Titles are bold by design, so a bold mark inside them adds nothing.
    const spans = current.map(span => ({ ...span, bold: Boolean(span.bold) && type !== 'title' && type !== 'subtitle' }));
    let line = '';
    for (let i = 0; i < spans.length;) {
      let end = i;
      let run = '';
      while (end < spans.length && spans[end].bold === spans[i].bold) {
        const { href } = spans[end];
        let text = '';
        while (end < spans.length && spans[end].bold === spans[i].bold && spans[end].href === href) text += spans[end++].text;
        run += href && text.trim() ? `[${text.replace(/\[/g, '(').replace(/\]/g, ')')}](${href})` : text;
      }
      line += spans[i].bold && run.trim() ? `**${run}**` : run;
      i = end;
    }
    line = line.replace(/ {2,}/g, ' ').trim();
    lines.push(line ? MARKS[type] + line : '');
    current = [];
  };
  const pending = () => current.some(span => span.text.trim());

  const walk = (node: Node, bold: boolean, href: string | undefined) => {
    if (node.nodeType === 3) {
      const text = (node.textContent || '').replace(/[\s\u00a0]+/g, ' ');
      if (text && (text !== ' ' || current.length)) current.push({ text, bold, href });
      return;
    }
    if (node.nodeType !== 1 && node.nodeType !== 11) return;
    const element = node as HTMLElement;
    const tag = node.nodeType === 1 ? element.tagName.toUpperCase() : '';
    if (/^(SCRIPT|STYLE|HEAD|TITLE|TEMPLATE|IFRAME|OBJECT|SVG)$/.test(tag)) return;
    if (tag === 'BR') return flush();
    if (tag === 'B' || tag === 'STRONG') bold = true;
    if (pasted && element.style?.fontWeight) bold = element.style.fontWeight === 'bold' || Number(element.style.fontWeight) >= 600;
    if (tag === 'A') href = safeHref(element.getAttribute('href') || '') || undefined;
    if (tag === 'TD' || tag === 'TH') current.push({ text: ' ' });

    const isBlock = BLOCKS.test(tag);
    if (!isBlock) return node.childNodes.forEach(child => walk(child, bold, href));
    if (pending()) flush();
    current = [];
    const outer = type;
    type = /^H[12]$/.test(tag) ? 'title' : /^H[3-6]$/.test(tag) ? 'subtitle' : tag === 'LI' ? 'bullet' : type;
    const before = lines.length;
    node.childNodes.forEach(child => walk(child, bold, href));
    if (pending()) flush();
    else if (lines.length === before && /^(P|DIV|H[1-6])$/.test(tag)) lines.push('');
    current = [];
    type = outer;
  };
  root.childNodes.forEach(child => walk(child, false, undefined));
  if (pending()) flush();
  return descriptionText(lines.join('\n'));
}
