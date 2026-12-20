# Contributing to Dealscope

Thanks for helping. Dealscope does arithmetic people make money decisions on. Changes that keep every figure traceable to an assumption the investor can see and change are the easiest to accept.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. There's nothing to install: Dealscope uses only what comes with Node.

```bash
npm run dev     # the app at http://localhost:8080
npm test        # run the tests (they use a pretend RentCast)
```

How it fits together:

| Path | What it does |
| --- | --- |
| `server.mjs` | Serves the app, and talks to RentCast with your key so the key never reaches the browser. |
| `site/lib/calc.js` | The numbers: loan payment, costs, cash flow, cap rate, cash-on-cash, DSCR and the highest offer that still passes. |
| `site/lib/csv.js` | Reads listing spreadsheets, including the file Redfin gives you, and writes the results. |
| `src/rentcast.js` | Sale listings and rent estimates from RentCast, with a monthly request limit and a cache. |
| `src/auth.js` | The password and sign-in sessions for the server. |
| `site/app/` | The app: your numbers, your listings, the scores and deal sheets. It also runs on its own, with no server. |
| `test/` | Tests using Node's built-in test runner and a pretend RentCast. |

## Guidelines

- **Every figure has a line.** If Dealscope shows a number, the deal sheet shows how it was worked out.
- **Estimates, not advice.** Wording never promises a return. Rent and costs are always labelled as estimates.
- **The key stays on the server.** Paid API keys never go to the browser.
- **No dependencies.** The server uses only Node; the app uses only the browser.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [MIT licence](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
