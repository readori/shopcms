import MarkdownIt from 'markdown-it';
import { describe, expect, it } from 'vitest';
import { renderMarkdown } from './markdown';
import { faqTransform } from './faq';

const md = new MarkdownIt({ html: false });
const transformed = (src: string) => {
  const tokens = md.parse(src, {});
  const Ctor = tokens[0]!.constructor as never;
  return md.renderer.render(faqTransform(tokens, Ctor), md.options, {});
};

describe('faqTransform via renderMarkdown({ faq: true })', () => {
  const src = [
    'Intro paragraph.',
    '',
    '## How long is shipping?',
    '',
    'About **3 days**.',
    '',
    '- tracked',
    '- insured',
    '',
    '## Can I return it?',
    '',
    'Yes, within 30 days.',
  ].join('\n');

  it('turns each ## section into details/summary and leaves the intro alone', () => {
    const html = renderMarkdown(src, { faq: true });
    expect(html.startsWith('<p>Intro paragraph.</p>')).toBe(true);
    expect(html.match(/<details>/g)).toHaveLength(2);
    expect(html.match(/<\/details>/g)).toHaveLength(2);
    expect(html).toContain('<summary>How long is shipping?</summary>');
    expect(html).toContain('<summary>Can I return it?</summary>');
    expect(html).toContain('<strong>3 days</strong>');
    // the answer sits INSIDE its details, before the next one opens
    const first = html.slice(html.indexOf('<details>'), html.indexOf('</details>'));
    expect(first).toContain('<li>insured</li>');
    expect(first).not.toContain('Yes, within 30 days');
  });

  it('is off by default: the same source renders ordinary headings', () => {
    const html = renderMarkdown(src);
    expect(html).toContain('<h2>How long is shipping?</h2>');
    expect(html).not.toContain('<details');
  });

  it('keeps html: false — raw HTML in questions and answers stays escaped', () => {
    const html = renderMarkdown(
      '## <img src=x onerror=alert(1)>\n\n<script>alert(1)</script>\n',
      { faq: true },
    );
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;img');
    expect(html).toContain('&lt;script&gt;');
  });

  it('keeps ### and deeper headings inside the open section', () => {
    const html = renderMarkdown('## Q\n\n### Sub\n\ntext\n', { faq: true });
    expect(html.match(/<details>/g)).toHaveLength(1);
    expect(html).toContain('<h3>Sub</h3>');
    expect(html.indexOf('<h3>')).toBeLessThan(html.indexOf('</details>'));
  });

  it('ends a section at a top-level # heading', () => {
    const html = renderMarkdown('## Q\n\nA\n\n# Contact\n\nmail us\n', { faq: true });
    expect(html.indexOf('</details>')).toBeLessThan(html.indexOf('<h1>Contact</h1>'));
  });

  it('does not treat ## inside a blockquote or list as a section', () => {
    const html = renderMarkdown('> ## Quoted\n\n- ## Listed\n', { faq: true });
    expect(html).not.toContain('<details');
  });

  it('a page with no ## headings is unchanged', () => {
    expect(renderMarkdown('Just text.\n', { faq: true })).toBe(renderMarkdown('Just text.\n'));
  });

  it('carries the heading source line on <summary> for the admin preview', () => {
    const html = renderMarkdown('## Q\n\nA\n', { faq: true, sourceMap: true });
    expect(html).toMatch(/<summary data-source-line="1"/);
  });
});

describe('faqTransform', () => {
  it('balances every open details, including at end of input', () => {
    const html = transformed('## A\n\nx\n\n## B\n\ny\n');
    expect(html.match(/<details>/g)?.length).toBe(html.match(/<\/details>/g)?.length);
  });
});
