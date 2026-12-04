# Bitcoin per Hand (working title)

A learning app (PWA, later Capacitor) plus a small gateway that shows how Bitcoin mining really works: users build a real block header from a live block template, change nonce, version bits, extranonce2 and ntime themselves, and compute one real double SHA-256 at a time, with every step explained. Hashing runs on the gateway; the app can verify the result locally.

Because the templates are real, a hash that meets the network target would be submitted as a real block paying the user's address. That is an honest property of the app, not its selling point.

Status: first prototype (plan step 1). The full plan (German) is in [PLAN.md](PLAN.md).

## Prototype: gateway + workbench page
- `gateway/gateway.py`: Python asyncio, standard library only. Opens one Stratum V1 connection per payout address to a solo pool (Bassin/ckpool; username = the user's address), serves the workbench page and computes exactly one double SHA-256 per click. A hash that meets the pool's share difficulty is submitted to the pool. Limits: 1 hash per second and 500 per day per visitor and address.
- `gateway/header.py`: header building and hashing with every intermediate step (coinbase, merkle branch, 80-byte header, both SHA-256 rounds). Same rules as Share Watch.
- `gateway/static/index.html`: the workbench (German). The browser re-computes the hash itself as a check.
- `tests/`: unit and end-to-end tests against the real Bassin captures in `../tests/fixtures/` and a small fake pool: `python -m unittest discover -s bitcoin-per-hand/tests -v`

Run it locally:

```
cd bitcoin-per-hand/gateway
DEMO=1 python3 gateway.py                         # without a pool: a captured real template (block 978,609)
POOL_HOST=umbrel.local POOL_PORT=3456 python3 gateway.py   # against Bassin from the home network
```

Then open http://localhost:5091.

On Umbrel it runs as the test app **Bitcoin per Hand (Test)** (`../hailmary-werkbank/`, needs Bassin). The image is `ghcr.io/croemer-alt/bitcoin-per-hand`.

This folder is **not** an Umbrel app (it has no `umbrel-app.yml`), so the community app store ignores it. The Umbrel test package lives in `../hailmary-werkbank/`. It reuses ideas and code from Share Watch (`../hailmary-sharewatch/`).
