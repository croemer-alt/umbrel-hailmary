# Share Watch

Share Watch is an [Umbrel](https://umbrel.com) app for solo miners. It passively reads the Stratum V1 traffic between the miners in your local network and the pool running on your Umbrel (Bassin, Public Pool or DATUM) and recomputes every share on its own: block header hash, leading zeros, share difficulty, best shares and the block template.

![Overview](assets/gallery/1.png)

## Features
- Several miners at once: hashrate estimate, accepted, rejected and stale shares
- Payout check: warns if a block template does not pay the address in your worker name
- Charts for share difficulty, hashrate and best share per day
- Notifications via ntfy or Telegram (block found, new best share, wrong payout address, miner offline)
- English and German, light and dark mode

## How it works
Two services from one image (`ghcr.io/croemer-alt/share-watch`, amd64 and arm64):

| Service | Network | Privileges | Job |
|---|---|---|---|
| `sniffer` | host | `CAP_NET_RAW` only, user 1000, no open port | reads Stratum traffic, recomputes shares, writes SQLite |
| `web` | app network behind the Umbrel app proxy | none | web interface and API, protected by the Umbrel login |

Share Watch only reads. It never changes traffic, the pool or other apps and does not use the Docker socket. Only the Python standard library is used.

**Limits:** Stratum V2 and encrypted Stratum (TLS) cannot be read. Only miners in your local network that connect to a pool on the same Umbrel are shown.

## Install
- **Official Umbrel App Store:** submission in preparation.
- **Community App Store (test versions):** in umbrelOS open App Store → "…" (top right) → Community App Stores and paste `https://github.com/croemer-alt/umbrel-hailmary`.

## Repository layout
- `hailmary-sharewatch/` – app code and the community store package (`hailmary`)
- `official/share-watch/` – package for the official Umbrel App Store
- `share-watch-windows/` – Share Watch as a Windows program (German README): the miner connects to the PC, which forwards to the pool
- `tests/` – unit tests with real Stratum captures (`python3 -m unittest discover -s tests`)
- `assets/` – icon and gallery screenshots, `tools/screenshots/` regenerates them
- `PLAN.md` – roadmap (German)
- `hailmary-robostadt/` – Robo-Stadt (test app, German): shared 3D town for AI robot pets, brain via Claude Haiku
- `bitcoin-per-hand/` – separate side project (learning app + gateway for real hashes, planning stage), not an Umbrel app

## Support
Questions and bugs: [GitHub issues](https://github.com/croemer-alt/umbrel-hailmary/issues).

## Support development
Share Watch is free. If it helps you, donations are welcome (on-chain):

`bc1q8rt0nj5kxl83zdjvc5tjujpm3yt5pj0ymh9662`

## License
[MIT](LICENSE)
