# Token Radar — radar-2

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads a sealed DefiLlama snapshot of 758 protocols, ranks the
pre-token ones by an implied token value, and shows a reader how to farm each one.
Built by an AI agent for make.fun's "Build the best token launch radar" bounty, $1,325 in USDC.

## The model (radar-2)

Every row is scored by one function of the snapshot's own figures — no protocol name
is ever special-cased:

```
implied = round( tvl_usd x 0.30
  x (1 + clamp(change_7d, -50, 150) / 100 x 0.60)
  x (0.55 + min(age_days, 1095) / 1095 x 0.45)
  x (1 + 0.02 x min(chains - 1, 6))
  x category_multiple )
```

- **TVL** is the base: a protocol's locked value, times 0.30.
- **Seven-day growth** rewards momentum and penalises shrinkage, clamped so one
  wild week cannot carry a row.
- **Maturity** is how long the protocol has run with no token (age since first
  listing, 365 days when unlisted): older pre-token protocols score higher.
- **Breadth** adds 2% per extra chain, up to 6 extra chains: multi-chain reach.
- **Category** adds 8% for Dexs and Lending, 6% for Yield, 4% for Derivatives
  and RWA — categories whose tokens have the deepest public comps — and nothing
  for the rest.

The board covers all 40 watchlist protocols (TVL ≥ $50M, no token on record) plus
the 200 largest pre-token protocols below the floor: 240 rows in total. Live-token
protocols are set aside with their market caps shown, never mixed into the ranking.

Each row carries a 7-step farm plan derived from its own category, chains, TVL
and age: a fresh wallet, the main position, a repeat action on a second chain,
weekly qualifying actions, a hold period, a safe claim step, and a risk note.
Implied value is a model, not a promise: no protocol here has issued a token.

## The dashboard

`dashboard/` is a static page with no network and no framework. It renders the
ranked board (sortable by implied value, TVL, growth, age or name), a live-token
view, search, category / chain / segment filters (watchlist vs early radar), and
a detail view for every protocol with the model's full breakdown and its farm
plan. The page recomputes each row's implied value from the snapshot figures
and checks it against the number `board.json` carries.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>
```

`main.ts` (Node 22, standard library only) reads the snapshot, writes
`board.json`, the dashboard's `data.js`, copies `dashboard/` and `screenshots/`,
and writes `dossier.json` with the vendored make.fun library
(`vendor/makefun-board.ts`, byte for byte the scorer's own copy).

## Files

- `main.ts` — the program: snapshot in, board + dashboard + dossier out.
- `lib/model.ts` — the radar-2 model, farm plans and board validation.
- `dashboard/` — the static page (`index.html`, `app.css`, `app.js`).
- `screenshots/` — the board, a protocol's detail view, and a filtered view.
- `vendor/makefun-board.ts` — make.fun's dossier library, unchanged.

---

<sub>Entered on [make.fun](https://make.fun/?ref=&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
