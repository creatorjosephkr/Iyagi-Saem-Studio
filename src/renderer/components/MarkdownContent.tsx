import React from 'react';

const SAFE_URL = /^https?:\/\//i;

function openLink(url: string): void {
  if (SAFE_URL.test(url)) void window.flowcut.openExternal(url);
}

const LinkButton: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => (
  <a
    href={href}
    onClick={(e) => {
      e.preventDefault();
      openLink(href);
    }}
    className="text-indigo-400 underline underline-offset-2 hover:text-indigo-300 cursor-pointer break-all"
  >
    {children}
  </a>
);

// Inline token pattern: code | link | bare url | bold | strike | italic
const INLINE_PATTERN =
  /(`[^`]+`)|(\[([^\]]+)\]\(([^)\s]+)\))|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])|(\*\*([^*]+)\*\*|__([^_]+)__)|(~~([^~]+)~~)|(\*([^*\s][^*]*)\*|(?<![A-Za-z0-9])_([^_\s][^_]*)_(?![A-Za-z0-9]))/g;

function renderInline(text: string, keyPrefix = 'i'): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let idx = 0;
  INLINE_PATTERN.lastIndex = 0;
  const re = new RegExp(INLINE_PATTERN.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    const key = `${keyPrefix}-${idx++}`;
    if (m[1]) {
      nodes.push(
        <code
          key={key}
          className="px-1.5 py-0.5 rounded bg-zinc-800 text-[0.9em] font-mono text-amber-300"
        >
          {m[1].slice(1, -1)}
        </code>,
      );
    } else if (m[2]) {
      nodes.push(
        <LinkButton key={key} href={m[4]}>
          {renderInline(m[3], key)}
        </LinkButton>,
      );
    } else if (m[5]) {
      nodes.push(
        <LinkButton key={key} href={m[5]}>
          {m[5]}
        </LinkButton>,
      );
    } else if (m[6]) {
      nodes.push(
        <strong key={key} className="font-bold text-white">
          {renderInline(m[7] ?? m[8] ?? '', key)}
        </strong>,
      );
    } else if (m[9]) {
      nodes.push(
        <del key={key} className="opacity-70">
          {renderInline(m[10], key)}
        </del>,
      );
    } else if (m[11]) {
      nodes.push(<em key={key}>{renderInline(m[12] ?? m[13] ?? '', key)}</em>);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function renderLines(lines: string[], keyPrefix: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  lines.forEach((line, i) => {
    if (i > 0) out.push(<br key={`${keyPrefix}-br-${i}`} />);
    out.push(...renderInline(line, `${keyPrefix}-${i}`));
  });
  return out;
}

type ListItem = { text: string; checked?: boolean };

const HEADING_CLASSES = [
  'text-lg font-bold text-white mt-4 mb-2',
  'text-base font-bold text-white mt-4 mb-2 pb-1 border-b border-zinc-800',
  'text-sm font-bold text-white mt-3 mb-1.5',
  'text-sm font-semibold text-zinc-200 mt-3 mb-1',
];

export const MarkdownContent: React.FC<{ content: string; className?: string }> = ({
  content,
  className = '',
}) => {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let key = 0;

  const isBlockStart = (l: string) =>
    /^\s*(#{1,6}\s|```|>|[-*+]\s|\d+[.)]\s)/.test(l) || /^\s*([-*_])(\s*\1){2,}\s*$/.test(l);

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code
    const fence = /^\s*```(.*)$/.exec(line);
    if (fence) {
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        code.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(
        <pre
          key={key++}
          className="my-2 p-3 rounded-lg bg-zinc-900 border border-zinc-800 overflow-x-auto text-xs font-mono text-zinc-200"
        >
          <code>{code.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    // Heading
    const heading = /^\s*(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = Math.min(heading[1].length, 4);
      const Tag = `h${level + 1}` as 'h2' | 'h3' | 'h4' | 'h5';
      blocks.push(
        <Tag key={key} className={HEADING_CLASSES[level - 1]}>
          {renderInline(heading[2], `h${key}`)}
        </Tag>,
      );
      key += 1;
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push(<hr key={key++} className="my-3 border-zinc-800" />);
      i += 1;
      continue;
    }

    // Blockquote
    if (/^\s*>/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        quote.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={key++}
          className="my-2 pl-3 border-l-4 border-indigo-500/60 text-zinc-400"
        >
          <MarkdownContent content={quote.join('\n')} />
        </blockquote>,
      );
      continue;
    }

    // Lists
    const ul = /^\s*[-*+]\s+/.test(line);
    const ol = /^\s*\d+[.)]\s+/.test(line);
    if (ul || ol) {
      const items: ListItem[] = [];
      const itemRe = ul ? /^\s*[-*+]\s+(.*)$/ : /^\s*\d+[.)]\s+(.*)$/;
      while (i < lines.length) {
        const m = itemRe.exec(lines[i]);
        if (m) {
          const task = /^\[([ xX])\]\s+(.*)$/.exec(m[1]);
          items.push(task ? { text: task[2], checked: task[1] !== ' ' } : { text: m[1] });
          i += 1;
        } else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) {
          // continuation line
          items[items.length - 1].text += ` ${lines[i].trim().replace(/^[-*+]\s+/, '• ')}`;
          i += 1;
        } else {
          break;
        }
      }
      const ListTag = ul ? 'ul' : 'ol';
      const k = key++;
      blocks.push(
        <ListTag
          key={k}
          className={`my-2 pl-5 space-y-1 ${ul ? 'list-disc' : 'list-decimal'} marker:text-zinc-500`}
        >
          {items.map((it, idx) => (
            <li
              key={idx}
              className={it.checked !== undefined ? 'list-none -ml-5 flex items-start gap-2' : ''}
            >
              {it.checked !== undefined && (
                <input
                  type="checkbox"
                  checked={it.checked}
                  readOnly
                  disabled
                  className="mt-1.5 accent-indigo-500"
                />
              )}
              <span>{renderInline(it.text, `l${k}-${idx}`)}</span>
            </li>
          ))}
        </ListTag>,
      );
      continue;
    }

    // Paragraph
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && (para.length === 0 || !isBlockStart(lines[i]))) {
      para.push(lines[i].trim());
      i += 1;
    }
    const k = key++;
    blocks.push(
      <p key={k} className="my-2 leading-relaxed">
        {renderLines(para, `p${k}`)}
      </p>,
    );
  }

  return <div className={`text-sm text-zinc-300 break-words ${className}`}>{blocks}</div>;
};
