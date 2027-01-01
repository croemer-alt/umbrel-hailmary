# Changelog

## 2.0.0 (unreleased)
- Package for the official Umbrel App Store (`official/share-watch`): app id `share-watch`, no init container, data folder shipped with the package.

## 1.10.0
- Pattern check, the ingredients of a share: nonce, extranonce 2, timestamp and version bits are now stored per share and compared between your best shares and all shares. That comparison is what makes counters (extranonce 2, timestamp) testable at all: whatever the miner counts up, the good shares must be spread like all the others. Each field on its own, every single bit of the nonce and of the version bits, and every pair of two fields in a grid. The limits are named in the app: three fields at once would have more boxes than there are good shares, and a free search over all combinations always finds something.
- The hash evaluation moved behind it, since the input fields are the more interesting question.

## 1.9.0
- Pattern check, two more evaluations: when a share arrived after a template change (mining.notify times are now recorded, and every share keeps the seconds since its template; with pure chance the shares spread evenly over the lifetime of a template, weighted by how long each template was in use), and whether certain digits turn up too often in the best shares (last digit, every one of the 48 free positions, the first digit after the zeros, and the nonce across its whole range).
- Hall of Fame details now show how long after the template change the share was found.
- The traffic light corrects for the number of tests (Bonferroni), so that more checks do not mean more false alarms.

## 1.8.1
- Fix: the hashrate stayed empty after an app update or restart until the pool next changed the share difficulty (or the miner reconnected). It is now estimated from the shares themselves after 10 shares, in the tile, the miner table and the 24 h chart. Until then the tile says how many shares are still needed.

## 1.8.0
- Pattern check: a new section tests your own shares against pure chance. Distribution of the hex digits (chi-squared), leading zeros against the expected one sixteenth per step, gaps between shares against the exponential distribution, and a memory test on consecutive shares. Each with a traffic light, a p-value and an explanation in plain words, in English and German.

## 1.7.0
- Hall of Fame details: click an entry to see every value its hash was computed from (version, previous block, Merkle root, timestamp, nBits, nonce, plus coinbase, extranonces and Merkle branches). The browser recomputes the hash step by step. Works for shares found from this version on; for older entries at most the nonce is still known.

## 1.6.1
- The extranonce1 search now also works with 2 to 8 bytes (Bassin 2.2 / CKPool 1.9 lets you set `nonce1length`). Before, Share Watch only showed "extranonce1 has 8 bytes, search not possible" after a restart in a running session.

## 1.6.0
- Hall of Fame: every share with at least 16 leading zeros (adjustable) and every block is kept forever with date, block height, difficulty, worker and full hash. Existing shares above the threshold are taken over on first start.
- Pool response time: time between a miner's submit and the pool's answer in milliseconds, as a tile, per miner and as a 24 h chart. Uses the kernel receive time of each packet.

## 1.5.3
- Donation address at the bottom of the app. English README, MIT license, changelog.

## 1.5.2
- Appearance setting: automatic, light or dark.

## 1.5.1
- App icon and gallery screenshots.

## 1.5.0
- Notifications via ntfy or Telegram: block found, new best share, shares above N leading zeros, wrong payout address, miner offline. Test button in the settings. The Telegram token is never shown again after saving.

## 1.4.0
- English and German interface.
- Charts: share difficulty, estimated hashrate (24 h) and best share per day, with tooltips and a table view.
- Light and dark mode following the system, phone layout.

## 1.3.0
- Settings page: extra pool ports, history length, ignore list, address shortening. Applied without restart.

## 1.2.0
- Several miners at once, each with its own connection state, hashrate estimate, accepted, rejected and stale shares.
- Known pool ports are watched automatically (Bassin 3456, Public Pool 2018, DATUM 23334).
- Payout check: warns if the coinbase does not pay the address in the worker name.

## 1.1.0
- Split into two services from one image: `sniffer` (host network, CAP_NET_RAW only, not root) and `web` (behind the Umbrel app proxy with Umbrel login, no privileges). Data in SQLite.

## 1.0.5
- Own multi-arch image on ghcr.io, pinned by digest.

## 1.0.4
- Tests based on real captures, Dockerfile, GitHub Actions build for amd64 and arm64.

## 1.0.0 – 1.0.3
- First community store version: passive Stratum V1 capture, share recomputation, extranonce1 search for ckpool-based pools.
