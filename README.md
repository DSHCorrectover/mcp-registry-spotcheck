# mcp-spotcheck

**Independent spot-check of MCP registry endpoints. Read-only. Zero dependencies.**

```bash
npx mcp-spotcheck mcp-registry --batch 50
```

## The pain point it answers

The official MCP registry lists 30,000+ servers. Enterprises wire agents to these endpoints. Nobody independently checks what those endpoints actually accept.

The full census found: **36.45% of reachable endpoints accept an anonymous handshake — no session binding, no auth** (n=6,923 probed, Wilson 34.9–38.0%). And **12.9% of listed servers drift** — registered as live, unreachable in reality (n=465, Wilson 11.9–14.0%).

This CLI re-runs the spot-check instrument behind that census on your terminal, against the registry as it stands today.

## What it does (and does not do)

- Fetches the live registry listing, takes a deterministic stratified sample (`--batch N`, seeded — reruns pick the same endpoints)
- Sends **one read-only `initialize` handshake** per endpoint. **No tools are ever invoked.** No payloads beyond the MCP handshake.
- Three verdicts per endpoint:
  - `reachable` — answers the handshake with a serverInfo
  - `ANONYMOUS-HANDSHAKE` — handshake succeeds with **no** `mcp-session-id` binding and no auth (exposure signal, not a verdict of exploitability)
  - `CLAIM-DRIFT (unreachable)` — registry lists it as a live server; endpoint does not answer
- Emits a summary with Wilson 95% intervals and a `--json` mode for pipelines

```bash
npx mcp-spotcheck mcp-registry --batch 50 --json > spotcheck.json
```

## Baseline you compare against

| Metric | T0 full census (2026-11-24) | DOI |
|---|---|---|
| Probed endpoints | 6,923 (of 20,000 listed) | |
| Anonymous handshake rate | 36.45% (Wilson 34.9–38.0%) | |
| Claim drift | 465 = 12.9% (Wilson 11.9–14.0%) | |

Full methodology, per-batch volumes, and frozen artifacts: **DOI [10.5281/zenodo.24618874](https://doi.org/10.5281/zenodo.24618874)** · 8-batch census repo: [DSHCorrectover/mcp-registry-census](https://github.com/DSHCorrectover/mcp-registry-census)

Note: this CLI's spot-sample numbers are **not** the census numbers — different sample space, single-batch intervals. Compare shape, don't merge digits. The registry has grown since T0 (20,000 → 30,000+ listed); today's live run tells you what that growth looks like on the exposure side.

## For teams that need more than a spot check

The spot check answers "is there exposure in this ecosystem?" The full census and the verdict feed answer "which endpoints, which drift class, what changed since last week (T+7/T+30 differential)."

- Full census artifacts (frozen, SHA-256 locked): DOI above
- Differential time-series (T+7/T+30) and per-endpoint verdict feed: [correctover.pages.dev](https://correctover.pages.dev) → [checkout / data access](https://correctover.pages.dev/checkout)

## Honest limits

- Spot sample (`--batch`) carries wide intervals at small N; run `--batch 200` for tighter ones
- A `200` on a stale route is still `reachable-no-init`; drift classification distinguishes handshake-level reality from registry claims
- Exposure ≠ exploitability. The anonymous handshake is a configuration signal for defenders, not an attack tool
- Nothing here is an RFC or IETF endorsement; the underlying receipt/verdict vocabulary is our individual IETF draft work

## Where the full data lives

`mcp-spotcheck` is the free spot-check. The full survey behind it — the frozen census (42,163 servers, SHA-256 anchored, weekly updates), the 229,827-vector ECR verdict library, and cross-implementation divergence baselines (Ed25519 11 impls, PQC 3,570 vectors) — is licensable. Every figure is third-party recomputable at its published anchor.

**Buy sheet (assets, subscriptions, CI gates):** https://correctover.pages.dev/buy-sheet

## License

MIT
