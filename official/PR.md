# Draft: pull request to getumbrel/umbrel-apps

**Title:** App Submission: Share Watch

Copy `official/share-watch/` (without this file) into the root of a fork of `getumbrel/umbrel-apps`, set `submission:` to the PR URL and open the PR with the text below.

---

# App Submission

### App name
Share Watch

### 256x256 SVG icon
https://raw.githubusercontent.com/croemer-alt/umbrel-hailmary/main/assets/icon.svg

### Gallery images (1440x900)
- https://raw.githubusercontent.com/croemer-alt/umbrel-hailmary/main/assets/gallery/1.png
- https://raw.githubusercontent.com/croemer-alt/umbrel-hailmary/main/assets/gallery/2.png
- https://raw.githubusercontent.com/croemer-alt/umbrel-hailmary/main/assets/gallery/3.png

### What it does
Share Watch is for solo miners who point their LAN miners at a pool app on their Umbrel (Bassin, Public Pool, DATUM). It passively reads the plaintext Stratum V1 traffic and recomputes every share: header hash, leading zeros, share difficulty, best shares, block template. It also checks that the coinbase pays the address in the worker name and can send notifications via ntfy or Telegram.

### Why host networking and CAP_NET_RAW
Share Watch needs host networking and CAP_NET_RAW in a small capture-only container (no open ports, runs as user 1000, all other capabilities dropped) to passively read the plaintext Stratum V1 traffic between local miners and the local pool. Only the interpreter copy `python-sniffer` carries `cap_net_raw` as a file capability, so nothing else in the image has it. It never modifies traffic or other apps and does not use the Docker socket. The web UI runs as a separate service behind the Umbrel app proxy with no capabilities and `no-new-privileges`; the two services share a SQLite database in `${APP_DATA_DIR}/data` (read-only for the web service).

### Image
- `ghcr.io/croemer-alt/share-watch`, public, multi-arch (linux/amd64, linux/arm64), pinned by index digest
- Built by GitHub Actions from https://github.com/croemer-alt/umbrel-hailmary (Dockerfile in the repo root), Python standard library only

### Source and license
https://github.com/croemer-alt/umbrel-hailmary (MIT)

### Testing
- 66 unit tests on real Stratum captures from Bassin (hashes and difficulties verified against the pool)
- Running for several weeks on umbrelOS (amd64, Fujitsu RX1330 M2) with an Antminer S19 XP Hydro on Bassin, via the community store `hailmary` (app id `hailmary-sharewatch`)
- arm64: TODO (Raspberry Pi)

### Default credentials
None. The UI is protected by the Umbrel login (app proxy auth enabled).
