# Bitcoin per Hand (working title)

A phone app (PWA, later Capacitor) plus a small gateway: players roll real Bitcoin header hashes by hand on live solo-pool block templates. The gateway builds the header and hashes on the server; if a hash ever meets the network target, a real block is submitted and pays the player's address.

Status: planning. The full plan (German) is in [PLAN.md](PLAN.md).

This folder is **not** an Umbrel app (it has no `umbrel-app.yml`), so the community app store ignores it. It reuses ideas and code from Share Watch (`../hailmary-sharewatch/`).
