# 栖物 QIWU · shopcms

**English** · [简体中文](README.zh-CN.md)

A bilingual (English / 简体中文) lifestyle store that runs entirely on Cloudflare Workers, D1 and R2.
It is built on the open-source [minshop](https://github.com/ddyy/minshop) engine (MIT) with a hand-painted
"warm gouache" theme, verified-buyer reviews, storefront filters and seven payment methods, and it deploys
from GitHub Actions in one click with no resources to create by hand.

![栖物 QIWU home page (V1 design mockup)](docs/design/mockups/V1-hero.jpg)

## Contents

- [Features](#features)
- [Quick start (local)](#quick-start-local)
- [Deploy](#deploy)
- [After going live](#after-going-live)
- [Payments](#payments)
- [Bilingual store](#bilingual-store)
- [Development](#development)
- [Documentation](#documentation)
- [Project layout](#project-layout)
- [Credits and license](#credits-and-license)

## Features

| Area | What you get |
| --- | --- |
| Storefront | Server-rendered pages with near-zero client JavaScript; cart, search and checkout all work with JS off |
| Design | The qiwu theme: warm gouache palette, LXGW WenKai headings, 48 px touch targets, WCAG AA contrast |
| Languages | English at `/`, Simplified Chinese at `/zh`; every product, category, page and menu item has a Chinese field |
| Catalog | Nested categories, full-text search (CJK aware), price / stock / category filters, sale prices with strike-through |
| Reviews | Star ratings from verified buyers only, moderated in Admin before they appear |
| Payments | Card, Apple Pay, Google Pay, PayPal, Alipay, WeChat Pay, Bitcoin Lightning; keys entered in Admin, encrypted at rest |
| Refunds | Stripe and PayPal refunds and disputes sync back to the order automatically |
| SEO | Per-language Product / Breadcrumb / ItemList / Organization structured data, hreflang sitemap with `lastmod` |
| Admin | Products, categories, pages, media, orders, customers, shipping, reviews, settings; CSV export |
| Agents | The same catalog and checkout over JSON (`/api/products`, `/api/checkout`) and an optional MCP server |
| Cost | Fits the Cloudflare free plan to start; payment providers charge their own fees |

## Quick start (local)

Requires **Node ≥ 22.12** (Node 22 is the tested line) and Git.

```sh
npm install
npm ci --prefix mcp
npm run provision:local -- --seed   # build, migrate + seed the local DB, write .dev.vars secrets
npm run dev                         # http://localhost:4321
```

- Storefront: `http://localhost:4321/`, Chinese: `/zh`, admin: `/admin`. The first admin visit opens the setup wizard.
- No provider keys go in files: payment, email and captcha keys are pasted in **Admin → Settings** and stored encrypted in D1.
- `npm run destroy:local` resets the local store.

## Deploy

One-click deploy runs from **GitHub Actions** and creates the D1 database, R2 buckets and Worker secrets for you.

1. Create a Cloudflare API token (template *Edit Cloudflare Workers* plus **D1 → Edit**) and copy your Account ID.
2. Add the repository secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and (strongly recommended) `QIWU_ADMIN_PASSWORD`.
3. Open **Actions → Deploy → Run workflow** on `main`.

Workflows never start by themselves: nothing runs on push, merge or pull request, and only `main` reaches production.
Re-running is safe: resources are reused, the admin password you changed is kept, and secrets are never rotated.
Step-by-step guide, optional variables and troubleshooting: **[docs/DEPLOY.md](docs/DEPLOY.md)**.

## After going live

1. Sign in at `/admin` with `QIWU_ADMIN_PASSWORD` (without it, open `/admin/setup` immediately and claim the store).
2. **Settings**: store name, time zone, announcement bar, payments, email, captcha.
3. **Products / Categories / Pages**: add content; fill the *Chinese* fields for the `/zh` store (empty fields fall back to English).
4. Optional: attach your own domain under Workers & Pages → your Worker → Domains & Routes.

## Payments

| Checkout button | Provider | Notes |
| --- | --- | --- |
| Card · Apple Pay · Google Pay | Stripe Checkout | Wallets appear automatically on supported devices |
| PayPal | PayPal Orders v2 | Refunds and disputes sync back |
| Alipay | Stripe, or Alipay Open Platform direct | Direct mode needs a CNY store |
| WeChat Pay | Stripe, or WeChat Pay APIv3 direct | Desktop QR code; H5 on phones when enabled |
| Lightning | phoenixd, LNbits or OpenNode | Agents can pay without a human |

Until a real method is configured, checkout offers a **demo** rail that creates unpaid test orders; it hides itself
once a real method is live. Setup for every provider, webhook URLs and sandbox checklists: **[docs/PAYMENTS.md](docs/PAYMENTS.md)**.

## Bilingual store

- English lives at `/`, Chinese at `/zh/…`; a language switch in the header keeps you on the same page.
- Interface text comes from `src/features/i18n/messages/{en,zh}.ts`; merchant content uses the `*_zh` columns.
- Search, sitemap and structured data are per language. Design and rules: [docs/design/I18N-ADR.md](docs/design/I18N-ADR.md).

## Development

| Command | What it does |
| --- | --- |
| `npm run dev` | Local dev server |
| `npm test` | Unit tests (Vitest) |
| `npm run test:d1` | Built Worker against an isolated local D1, including a full demo checkout |
| `npm run theme:check && npm run test:storefront-contract` | Theme rules and storefront contract; run after any theme change |
| `npm run verify` | The merge gate: tests, type checks, build, D1 integration, MCP and scaffold checks |

`npm run verify` must be green before anything is merged. CI runs the same command (Actions → Verify, started by hand).
Contributor rules: [AGENTS.md](AGENTS.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md).

## Documentation

| Document | Read it for |
| --- | --- |
| [docs/DEPLOY.md](docs/DEPLOY.md) | One-click deploy, secrets, variables, troubleshooting (Chinese) |
| [docs/PAYMENTS.md](docs/PAYMENTS.md) | Turning on each payment method, refund and dispute sync (Chinese) |
| [CUSTOMIZING.md](CUSTOMIZING.md) | Changing the theme, header, footer, product card and tokens |
| [docs/REFERENCE.md](docs/REFERENCE.md) | Full engine reference: admin auth, caching, architecture, settings, media, search, accounts, MCP, agent API |
| [docs/design/V1-SPEC.md](docs/design/V1-SPEC.md) | The visual spec of the qiwu theme |
| [docs/UPSTREAM-DIVERGENCE.md](docs/UPSTREAM-DIVERGENCE.md) | Every change made to minshop upstream files |

## Project layout

```text
src/themes/qiwu/     the store's theme (selected in theme.config.json)
src/features/        domain modules: payments, refunds, i18n, seo, storefront, products, orders…
src/pages/           routes: storefront, /zh, /admin, /api
migrations/          D1 schema, additive only
mcp/                 optional MCP server
scripts/             provisioning, deploy and check scripts
docs/                deploy, payments, reference, design specs and ADRs
```

## Credits and license

Built on [minshop](https://github.com/ddyy/minshop) by its authors (MIT); the imported upstream commit is recorded in
`.minshop-upstream`. Headings use [LXGW WenKai](https://github.com/lxgw/LxgwWenKai) (SIL OFL 1.1).
This project is released under the [MIT License](LICENSE).
