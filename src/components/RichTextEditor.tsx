import React, { useEffect, useRef, useState } from 'react';
import { Bold, Link as LinkIcon, List, RemoveFormatting, Undo2 } from 'lucide-react';
import { domToRichText, parseRichText, richTextToHtml, safeHref, spansToHtml } from '../utils/richText';

type Style = 'h2' | 'h3' | 'p';
const STYLES: { tag: Style; label: string; className: string }[] = [
  { tag: 'h2', label: 'تیتر', className: 'text-base font-extrabold' },
  { tag: 'h3', label: 'زیرتیتر', className: 'text-sm font-bold' },
  { tag: 'p', label: 'متن ساده', className: 'text-xs' },
];

/** Large description box: titles, bold, lists and links look here the way customers see them. */
export function RichTextEditor({ value, onChange, labelId, placeholder = 'توضیحات محصول را اینجا بنویسید…', disabled = false }: {
  value: string; onChange: (value: string) => void; labelId: string; placeholder?: string; disabled?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef<string | null>(null);
  const savedRange = useRef<Range | null>(null);
  const [active, setActive] = useState({ style: 'p' as Style, bold: false, list: false, link: false });
  const [link, setLink] = useState<{ text: string | null; href: string; error?: string } | null>(null);

  // Refill the box only when the text changed elsewhere (another product, a restored draft), so the cursor never jumps.
  useEffect(() => {
    if (box.current && value !== shown.current) {
      box.current.innerHTML = richTextToHtml(value);
      shown.current = value;
      savedRange.current = null;
      setLink(null);
    }
  }, [value]);

  const selectedRange = () => {
    const selection = window.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    return range && box.current?.contains(range.commonAncestorContainer) ? range : null;
  };
  const closest = (selector: string) => {
    const node = selectedRange()?.startContainer;
    const found = (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>(selector);
    return found && box.current?.contains(found) && found !== box.current ? found : null;
  };

  useEffect(() => {
    const update = () => {
      const range = selectedRange();
      if (!range) return;
      savedRange.current = range.cloneRange();
      const heading = closest('h2,h3');
      setActive({
        style: heading ? heading.tagName.toLowerCase() as Style : 'p',
        bold: !heading && document.queryCommandState('bold'), list: Boolean(closest('li')), link: Boolean(closest('a')),
      });
    };
    document.addEventListener('selectionchange', update);
    return () => document.removeEventListener('selectionchange', update);
  }, []);

  const emit = () => {
    const text = domToRichText(box.current!);
    shown.current = text;
    onChange(text);
  };
  const focusBox = () => {
    box.current?.focus();
    const selection = window.getSelection();
    if (!savedRange.current || !selection) return;
    selection.removeAllRanges();
    selection.addRange(savedRange.current);
  };
  const run = (command: string, argument?: string) => document.execCommand(command, false, argument);

  const applyStyle = (tag: Style) => {
    focusBox();
    if (closest('li')) run('insertUnorderedList');
    run('formatBlock', `<${closest(tag) && tag !== 'p' ? 'p' : tag}>`);
    emit();
  };
  const toggleList = () => {
    focusBox();
    if (closest('h2,h3')) run('formatBlock', '<p>');
    run('insertUnorderedList');
    emit();
  };
  const toggleBold = () => { focusBox(); run('bold'); emit(); };
  const clearStyle = () => {
    focusBox();
    run('unlink');
    run('removeFormat');
    if (closest('li')) run('insertUnorderedList');
    run('formatBlock', '<p>');
    emit();
  };

  const openLink = () => {
    focusBox();
    const existing = closest('a');
    if (existing) {
      const range = document.createRange();
      range.selectNodeContents(existing);
      savedRange.current = range;
      focusBox();
    }
    // With nothing selected, the words of the link are asked for too.
    setLink({ text: existing || !(selectedRange()?.collapsed ?? true) ? null : '', href: existing?.getAttribute('href') || '' });
  };
  const applyLink = () => {
    if (!link) return;
    const href = safeHref(link.href);
    if (!href) return setLink({ ...link, error: 'آدرس لینک درست نیست. نمونه: https://inanagold.ir/shop' });
    focusBox();
    if (link.text === null) run('createLink', href);
    else run('insertHTML', `${spansToHtml([{ text: link.text.trim() || link.href.trim(), href }])}&nbsp;`);
    setLink(null);
    emit();
  };
  const removeLink = () => { focusBox(); run('unlink'); setLink(null); emit(); };

  const paste = (event: React.ClipboardEvent) => {
    event.preventDefault();
    const html = event.clipboardData.getData('text/html');
    // Only the supported marks survive; foreign fonts, colours and sizes are dropped.
    const text = html
      ? domToRichText(new DOMParser().parseFromString(html, 'text/html').body, true)
      : event.clipboardData.getData('text/plain');
    const lines = parseRichText(text);
    if (!lines.length) return;
    run('insertHTML', lines.length === 1 && lines[0].type === 'text' ? spansToHtml(lines[0].spans) : richTextToHtml(text));
    emit();
  };

  const button = (on: boolean) => `h-9 min-w-9 px-3 rounded-lg border inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${on ? 'bg-[#D4AF37] border-[#D4AF37] text-black' : 'bg-[#060B14] border-slate-700 text-white hover:border-[#D4AF37]'}`;
  // Keeps the selected words selected while a button is pressed.
  const keep = (event: React.MouseEvent) => event.preventDefault();
  const field = 'bg-[#060B14] border border-slate-700 focus:border-[#D4AF37] rounded-lg px-3 py-2 text-white outline-none';
  const linkKeys = (event: React.KeyboardEvent) => {
    if (event.key === 'Enter') { event.preventDefault(); applyLink(); }
    if (event.key === 'Escape') setLink(null);
  };

  return (
    <div>
      <div role="toolbar" aria-label="ابزار نوشتن متن" className="flex flex-wrap items-center gap-1.5 mb-2">
        {STYLES.map(({ tag, label, className }) => (
          <button key={tag} type="button" onMouseDown={keep} onClick={() => applyStyle(tag)} aria-pressed={active.style === tag && !active.list} className={`${button(active.style === tag && !active.list)} ${className}`}>{label}</button>
        ))}
        <span className="w-px h-6 bg-slate-700 mx-1" aria-hidden="true" />
        <button type="button" onMouseDown={keep} onClick={toggleBold} aria-pressed={active.bold} className={button(active.bold)}><Bold className="w-4 h-4" />بولد</button>
        <button type="button" onMouseDown={keep} onClick={toggleList} aria-pressed={active.list} className={button(active.list)}><List className="w-4 h-4" />فهرست</button>
        <button type="button" onMouseDown={keep} onClick={openLink} aria-pressed={active.link} className={button(active.link)}><LinkIcon className="w-4 h-4" />لینک</button>
        <span className="w-px h-6 bg-slate-700 mx-1" aria-hidden="true" />
        <button type="button" onMouseDown={keep} onClick={clearStyle} className={button(false)}><RemoveFormatting className="w-4 h-4" />حذف قالب</button>
        <button type="button" onMouseDown={keep} onClick={() => { focusBox(); run('undo'); emit(); }} className={button(false)}><Undo2 className="w-4 h-4" />برگشت</button>
      </div>

      {link && (
        <div className="mb-2 p-3 rounded-xl border border-[#D4AF37]/40 flex flex-wrap items-center gap-2">
          {link.text !== null && <input autoFocus aria-label="نوشتهٔ لینک" placeholder="نوشته‌ای که مشتری می‌بیند" value={link.text} onChange={e => setLink({ ...link, text: e.target.value })} onKeyDown={linkKeys} className={`${field} flex-1 min-w-48`} />}
          <input autoFocus={link.text === null} dir="ltr" aria-label="آدرس لینک" placeholder="https://inanagold.ir/shop" value={link.href} onChange={e => setLink({ ...link, href: e.target.value, error: undefined })} onKeyDown={linkKeys} className={`${field} flex-1 min-w-48`} />
          <button type="button" onClick={applyLink} className={button(true)}>ثبت لینک</button>
          {active.link && <button type="button" onClick={removeLink} className={button(false)}>حذف لینک</button>}
          <button type="button" onClick={() => setLink(null)} className={button(false)}>انصراف</button>
          {link.error && <p role="alert" className="w-full text-rose-400">{link.error}</p>}
        </div>
      )}

      <div
        ref={box}
        contentEditable={!disabled}
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-labelledby={labelId}
        dir="rtl"
        data-empty={!value.trim()}
        data-placeholder={placeholder}
        onFocus={() => run('defaultParagraphSeparator', 'p')}
        onInput={emit}
        onPaste={paste}
        onDrop={event => event.preventDefault()}
        className="inana-rich inana-rich-editor w-full h-96 min-h-48 overflow-y-auto resize-y bg-[#060B14] border border-slate-700 focus:border-[#D4AF37] rounded-xl px-4 py-3 text-sm text-white outline-none"
      />
    </div>
  );
}
