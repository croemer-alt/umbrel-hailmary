# Bitcoin per Hand (working title)

A learning app (PWA, later Capacitor) plus a small gateway that shows how Bitcoin mining really works: users build a real block header from a live block template, change nonce, version bits, extranonce2 and ntime themselves, and compute one real double SHA-256 at a time, with every step explained. Hashing runs on the gateway; the app can verify the result locally.

Because the templates are real, a hash that meets the network target would be submitted as a real block paying the user's address. That is an honest property of the app, not its selling point.

Status: planning. The full plan (German) is in [PLAN.md](PLAN.md).

This folder is **not** an Umbrel app (it has no `umbrel-app.yml`), so the community app store ignores it. It reuses ideas and code from Share Watch (`../hailmary-sharewatch/`).
