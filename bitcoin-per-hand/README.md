# Bitcoin per Hand (working title)

A learning app (PWA, later Capacitor) plus a small gateway that shows how Bitcoin mining really works: users build a real block header from a live block template, change nonce, version bits, extranonce2 and ntime themselves, and compute one real double SHA-256 at a time, with every step explained. Hashing runs on the gateway; the app can verify the result locally.

Because the templates are real, a hash that meets the network target would be submitted as a real block paying the user's address. That is an honest property of the app, not its selling point.

Status: first prototype (plan step 1). The full plan (German) is in [PLAN.md](PLAN.md).

## Prototype: gateway + workbench page
- `gateway/gateway.py`: Python asyncio, standard library only. Serves the workbench page and computes exactly one double SHA-256 per click. Limits: 1 hash per second and 500 per day per visitor and address. Two modes:
  - `MODE=node` (default when `RPC_URL` is set): own block templates from Bitcoin Core via `getblocktemplate` (`gateway/template.py`). One template for everyone, a per-user coinbase paying 98% to the user and 2% (`FEE_PERCENT`) to `FEE_ADDRESS`, plus the witness commitment. A hash that meets the network target is assembled into a full block and sent with `submitblock`.
  - `MODE=pool`: one Stratum V1 connection per payout address to a solo pool (Bassin/ckpool). Hashes that meet the pool's share difficulty are submitted to the pool. Note: ckpool never accepts a block below difficulty 1, even on regtest.
- `gateway/header.py`: header building and hashing with every intermediate step (coinbase, merkle branch, 80-byte header, both SHA-256 rounds). Same rules as Share Watch.
- `gateway/static/index.html`: the workbench (German). The browser re-computes the hash itself as a check.
- `gateway/static/lernen.html`: learning path (German) with 8 lessons. Each has an animated explainer film (captions, optional narration via the device's speech synthesis) built from the live template values, a short task, and badges. Shared browser code (SHA-256, header building, badges) is in `gateway/static/bph.js`.
- `tests/`: unit tests, CI end-to-end runs on regtest (`regtest_e2e.py`: own templates against Bitcoin Core, and via ckpool), and tests against the real Bassin captures in `../tests/fixtures/` and a small fake pool: `python -m unittest discover -s bitcoin-per-hand/tests -v`

Run it locally:

```
cd bitcoin-per-hand/gateway
DEMO=1 python3 gateway.py                         # without a pool: a captured real template (block 978,609)
RPC_URL=http://127.0.0.1:8332 RPC_USER=... RPC_PASS=... python3 gateway.py   # own templates from your node
MODE=pool POOL_HOST=umbrel.local POOL_PORT=3456 python3 gateway.py        # against Bassin from the home network
```

Then open http://localhost:5091.

On Umbrel it runs as the test app **Bitcoin per Hand (Test)** (`../hailmary-werkbank/`, needs the Bitcoin Node app). The image is `ghcr.io/croemer-alt/bitcoin-per-hand`.

This folder is **not** an Umbrel app (it has no `umbrel-app.yml`), so the community app store ignores it. The Umbrel test package lives in `../hailmary-werkbank/`. It reuses ideas and code from Share Watch (`../hailmary-sharewatch/`).
