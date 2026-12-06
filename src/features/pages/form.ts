import { parseTranslationField } from '../i18n/content.ts';
import { normalizePageLayout, type PageLayout } from './layouts.ts';

const MAX_TITLE = 120;
const MAX_BODY = 100_000;

export interface PageFields {
  title: string;
  /** Raw slug as typed; '' means "derive it from the title". */
  slug: string;
  body_markdown: string;
  published: number;
  /** Always a known preset — unknown submissions fall back to the default. */
  layout: PageLayout;
  /** Optional Chinese title / Markdown body; NULL = fall back to English. */
  title_zh: string | null;
  body_zh: string | null;
}

/**
 * Parse and validate the page form. Returns either the fields or a single
 * user-facing message, matching parseProductForm's shape.
 */
export function parsePageForm(form: FormData): { data: PageFields } | { error: string } {
  const title = String(form.get('title') ?? '').trim();
  if (!title) return { error: 'Title is required.' };
  if (title.length > MAX_TITLE) {
    return { error: `Title must be ${MAX_TITLE} characters or fewer.` };
  }

  const body = String(form.get('body_markdown') ?? '');
  if (body.length > MAX_BODY) {
    return { error: `Page content must be ${MAX_BODY.toLocaleString()} characters or fewer.` };
  }

  const titleZh = parseTranslationField(form.get('title_zh'), MAX_TITLE);
  if ('tooLong' in titleZh) {
    return { error: `Chinese title must be ${MAX_TITLE} characters or fewer.` };
  }
  // Like the English body, keep leading whitespace (it is meaningful Markdown);
  // only an all-blank value counts as "no translation".
  const rawBodyZh = String(form.get('body_zh') ?? '');
  if (rawBodyZh.length > MAX_BODY) {
    return { error: `Chinese page content must be ${MAX_BODY.toLocaleString()} characters or fewer.` };
  }

  return {
    data: {
      title,
      slug: String(form.get('slug') ?? '').trim(),
      body_markdown: body,
      // Checkbox: present = on. Any other truthy encoding ('1', 'true') also works.
      published: form.get('published') ? 1 : 0,
      layout: normalizePageLayout(form.get('layout')),
      title_zh: titleZh.value,
      body_zh: rawBodyZh.trim() === '' ? null : rawBodyZh,
    },
  };
}
