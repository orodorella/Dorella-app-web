import Link from 'next/link';
import type { ReactNode } from 'react';

/**
 * Renderizador Markdown MÍNIMO y SEGURO para el blog: produce elementos React (nunca HTML crudo), así que el
 * contenido editorial no puede inyectar scripts. Soporta: ## / ### (el título del artículo es el único h1; «# » se
 * trata como h2), párrafos, listas (- / 1.), **negrita**, *cursiva* y [enlaces](url) internos (/ruta) o https.
 */
export type Inline = { t: 'text'; v: string } | { t: 'b'; v: Inline[] } | { t: 'i'; v: Inline[] } | { t: 'a'; href: string; v: Inline[] };
export type Block =
  | { t: 'h2'; v: Inline[] } | { t: 'h3'; v: Inline[] } | { t: 'p'; v: Inline[] }
  | { t: 'ul'; v: Inline[][] } | { t: 'ol'; v: Inline[][] };

export function isSafeHref(href: string): boolean {
  if (/^\/(?!\/)[A-Za-z0-9._~\-/?=&%#]*$/.test(href)) return true;
  try { const u = new URL(href); return u.protocol === 'https:' && !u.username && !u.password; } catch { return false; }
}

export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  // Cuantificadores ACOTADOS: sin retroceso cuadrático con entradas patológicas (p. ej. 60 000 «[»).
  const re = /\*\*([^*\n]{1,500})\*\*|\*([^*\n]{1,500})\*|\[([^\]\n]{1,300})\]\(([^)\s]{1,500})\)/g;
  let last = 0;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    if (m.index > last) out.push({ t: 'text', v: src.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ t: 'b', v: parseInline(m[1]) });
    else if (m[2] !== undefined) out.push({ t: 'i', v: parseInline(m[2]) });
    else if (isSafeHref(m[4])) out.push({ t: 'a', href: m[4], v: parseInline(m[3]) });
    else out.push({ t: 'text', v: m[3] }); // enlace inseguro (javascript:, data:, http): solo el texto
    last = m.index + m[0].length;
  }
  if (last < src.length) out.push({ t: 'text', v: src.slice(last) });
  return out;
}

export function parseMarkdown(src: string): Block[] {
  const blocks: Block[] = [];
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  let para: string[] = [];
  let list: { kind: 'ul' | 'ol'; items: string[] } | null = null;
  const flushPara = () => { if (para.length) { blocks.push({ t: 'p', v: parseInline(para.join(' ')) }); para = []; } };
  const flushList = () => { if (list) { blocks.push({ t: list.kind, v: list.items.map(parseInline) }); list = null; } };
  for (const raw of lines) {
    const line = raw.trimEnd();
    const h = /^(#{1,3})\s+(.+)$/.exec(line);
    const ul = /^[-*]\s+(.+)$/.exec(line);
    const ol = /^\d+[.)]\s+(.+)$/.exec(line);
    if (!line.trim()) { flushPara(); flushList(); continue; }
    if (h) { flushPara(); flushList(); blocks.push({ t: h[1].length === 3 ? 'h3' : 'h2', v: parseInline(h[2]) }); continue; }
    if (ul || ol) {
      flushPara();
      const kind = ul ? 'ul' : 'ol';
      if (list && list.kind !== kind) flushList();
      if (!list) list = { kind, items: [] };
      list.items.push((ul ?? ol)![1]);
      continue;
    }
    flushList();
    para.push(line.trim());
  }
  flushPara(); flushList();
  return blocks;
}

/** Texto plano del contenido (para resúmenes y comprobaciones). */
export function markdownToText(src: string): string {
  const flat = (xs: Inline[]): string => xs.map((x) => (x.t === 'text' ? x.v : flat(x.v))).join('');
  return parseMarkdown(src).map((b) => (b.t === 'ul' || b.t === 'ol' ? b.v.map(flat).join(' ') : flat(b.v))).join(' ');
}

function renderInline(xs: Inline[], keyPrefix = 'i'): ReactNode[] {
  return xs.map((x, i) => {
    const key = `${keyPrefix}${i}`;
    if (x.t === 'text') return x.v;
    if (x.t === 'b') return <strong key={key}>{renderInline(x.v, key)}</strong>;
    if (x.t === 'i') return <em key={key}>{renderInline(x.v, key)}</em>;
    return x.href.startsWith('/')
      ? <Link key={key} href={x.href} className="text-wine underline underline-offset-2 hover:text-wine-light">{renderInline(x.v, key)}</Link>
      : <a key={key} href={x.href} target="_blank" rel="noopener noreferrer" className="text-wine underline underline-offset-2 hover:text-wine-light">{renderInline(x.v, key)}</a>;
  });
}

export function Markdown({ source }: { source: string }) {
  return (
    <>
      {parseMarkdown(source).map((b, i) => {
        if (b.t === 'h2') return <h2 key={i} className="mt-10 mb-3 text-2xl text-stone-900" style={{ fontFamily: 'var(--font-playfair)' }}>{renderInline(b.v)}</h2>;
        if (b.t === 'h3') return <h3 key={i} className="mt-7 mb-2 text-xl text-stone-900" style={{ fontFamily: 'var(--font-playfair)' }}>{renderInline(b.v)}</h3>;
        if (b.t === 'ul') return <ul key={i} className="my-4 list-disc space-y-1.5 pl-6 text-stone-700">{b.v.map((li, j) => <li key={j}>{renderInline(li)}</li>)}</ul>;
        if (b.t === 'ol') return <ol key={i} className="my-4 list-decimal space-y-1.5 pl-6 text-stone-700">{b.v.map((li, j) => <li key={j}>{renderInline(li)}</li>)}</ol>;
        return <p key={i} className="my-4 leading-relaxed text-stone-700">{renderInline(b.v)}</p>;
      })}
    </>
  );
}
