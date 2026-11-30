# everfront.github.io

The Everfront Research website, [everfront.in](https://everfront.in): a static
[Astro](https://astro.build) site on GitHub Pages.

- `/` — home page
- `/analyzer/` — the portfolio analyzer: set asset weights, see backtest and retirement
  results. Its numbers come from the PortfolioAnalyzer API (a separate, private repository;
  see its README, "Website API") at `https://api.everfront.in`.
- `/blog/` — posts, written in Markdown in `src/content/blog/`

## Development

Needs Node.js 22.23.4 or later.

```bash
npm install
npm run dev       # http://localhost:4321
npm run build     # type-checks, then builds into dist/
npm run preview   # serves dist/
```

During `npm run dev` the analyzer calls the API at `http://localhost:8000`
(`.env.development`); start it from the PortfolioAnalyzer repository with

```bash
uvicorn --factory portfolio_analyzer.api:create_app --port 8000
```

## Writing a blog post

Add `src/content/blog/<slug>.md`; it is published at `/blog/<slug>/`:

```markdown
---
title: Why rebalance once a year
date: 2026-12-01
summary: One line for the list of posts and for link previews.
tags: [rebalancing]
draft: true   # shown only by `npm run dev` until removed
---

The post, in Markdown.
```

## Layout

```
src/layouts/Base.astro     page frame: header, navigation, footer
src/styles/global.css      Solarized Dark colours and base styles
src/pages/                 one file per page; blog/[...slug].astro renders each post
src/content.config.ts      the blog's front matter schema
src/analyzer/              the analyzer (Svelte): api.ts (API client), WeightGrid,
                           Headline, Analyzer, charts/ (ECharts options and wrapper)
public/CNAME               everfront.in
```

## Deployment

Pushing to `main` runs `.github/workflows/deploy.yml`, which builds the site and publishes
it to GitHub Pages. The repository's Pages source must be set to "GitHub Actions".
