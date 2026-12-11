# Inner Compass

A small, responsive vanilla JavaScript single-page personality quiz. Includes 50 original questions, local progress saving, answer review, downloadable results, and four preference breakdowns. No backend, accounts, remote fonts, analytics, or external runtime requests.

## Run

Requires Node.js 22+.

```sh
npm ci
npm run dev
```

## Test and build

```sh
npm test
npm run build
npm run preview -- --port 4173
```

Tests cover all 16 type combinations, ties, data validation, corrupt/blocked storage, the complete 50-question UI flow, restoring progress, reviewing answers, and resetting. UI integration tests run against the production bundle in JSDOM; these are not real-browser visual tests.

## Committed production output

`site/` is intentionally tracked in Git as the requested deployable build output. Publish that folder on any static host. Relative asset paths support subdirectory hosting. The app does not use URL routing, so no SPA rewrite rule is needed. Re-run `npm run build` after source changes and commit the updated `site/` files too.

## Scoring and privacy

Answers use five steps from strongly disagree (-2) through neutral (0) to strongly agree (+2). Each original question targets one pole of E/I, S/N, T/F, or J/P. Opposite-pole items are reverse-scored. Each pair's signed average is mapped to a 0–100 answer-lean scale; above/below 50 selects the relevant pole. Exact ties are shown as X, never silently assigned. Percentages are descriptive scores, not probabilities, diagnostic confidence, or ability measures. The first two dimensions have 13 questions each; the other two have 12 each. Per-dimension normalization handles the differing counts.

Answers and current question are stored only in this browser's localStorage under `inner-compass-v1`. Clearing browser site data removes progress. If storage is blocked, the quiz remains usable in memory and displays a warning after an attempted save. Start fresh / Take it again clears the previous answers after confirmation.

This is an independent MBTI-style self-reflection activity, not the official MBTI® assessment, a scientifically validated test, or a diagnosis. The questions and descriptions are original. No personality preference is presented as better than another.
