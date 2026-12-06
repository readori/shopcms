import type { Token } from 'markdown-it';

/**
 * FAQ accordion transform (ADR-002 §5).
 *
 * Runs on markdown-it's TOKEN stream, after parsing and before rendering, inside
 * the same server-side renderMarkdown() the storefront and the admin preview
 * share. Because it only rearranges tokens the parser already produced — with
 * `html: false` still in force — no author text ever becomes markup: each
 * top-level `##` heading becomes `<summary>` and its section becomes the body of
 * a `<details>`, nothing more.
 *
 *   ## Question        →  <details>
 *   Answer…                 <summary>Question</summary>
 *   ## Next question        <p>Answer…</p>
 *                         </details> <details>…
 *
 * Content before the first `##` (an intro) is left untouched. A section ends at
 * the next top-level `##`, or at a top-level `#` (a new top-level part of the
 * page should not be swallowed by the last question). `##` headings nested in
 * quotes or lists are not sections and are left alone.
 */

export type TokenCtor = new (type: string, tag: string, nesting: 1 | 0 | -1) => Token;

const isTopHeading = (token: Token, tag: 'h1' | 'h2'): boolean =>
  token.type === 'heading_open' && token.level === 0 && token.tag === tag;

export function faqTransform(tokens: Token[], TokenClass: TokenCtor): Token[] {
  const out: Token[] = [];
  let open = false;

  const close = () => {
    if (!open) return;
    out.push(new TokenClass('details_close', 'details', -1));
    open = false;
  };

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;

    if (isTopHeading(token, 'h1')) {
      close();
      out.push(token);
      continue;
    }

    if (isTopHeading(token, 'h2')) {
      close();
      const details = new TokenClass('details_open', 'details', 1);
      details.block = true;
      const summary = new TokenClass('summary_open', 'summary', 1);
      summary.block = true;
      summary.map = token.map; // lets the admin preview map a click to the heading line
      out.push(details, summary);
      // heading_open, inline, heading_close — keep the inline (it carries the
      // formatted text), swap the wrapper.
      const inline = tokens[i + 1];
      const end = tokens[i + 2];
      if (inline?.type === 'inline' && end?.type === 'heading_close') {
        out.push(inline);
        i += 2;
      }
      const closing = new TokenClass('summary_close', 'summary', -1);
      closing.block = true;
      out.push(closing);
      open = true;
      continue;
    }

    out.push(token);
  }
  close();
  return out;
}
