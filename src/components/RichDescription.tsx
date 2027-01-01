import React from 'react';
import { parseRichText, type RichLine } from '../utils/richText';

const Spans = ({ line }: { line: RichLine }) => <>{line.spans.map(({ text, bold, href }, index) => {
  const sameSite = href && (href.startsWith('/') || /^https?:\/\/(www\.)?inanagold\.ir(\/|$)/i.test(href) || /^(mailto|tel):/i.test(href));
  const content = href ? <a href={href} {...(sameSite ? {} : { target: '_blank', rel: 'noopener noreferrer' })}>{text}</a> : text;
  return bold ? <b key={index}>{content}</b> : <React.Fragment key={index}>{content}</React.Fragment>;
})}</>;

/** A product description with the titles, bold words, lists and links the owner gave it. */
export function RichDescription({ text, className = '' }: { text: string | undefined; className?: string }) {
  const lines = parseRichText(text);
  if (!lines.length) return null;
  const blocks: React.ReactNode[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.type === 'bullet') {
      const start = i;
      while (lines[i + 1]?.type === 'bullet') i++;
      blocks.push(<ul key={start}>{lines.slice(start, i + 1).map((item, index) => <li key={index}><Spans line={item} /></li>)}</ul>);
    } else {
      const Tag = line.type === 'title' ? 'h2' : line.type === 'subtitle' ? 'h3' : 'p';
      blocks.push(<Tag key={i}>{line.spans.length ? <Spans line={line} /> : <br />}</Tag>);
    }
  }
  return <div className={`inana-rich ${className}`}>{blocks}</div>;
}
