# dsh-clip-temp

Official-style package layout for a DeepSeek Harness plugin: long pasted text becomes a temporary TXT snapshot, a compact editable capsule in the composer, and finally a native `@file` mention when the message is sent.

Current package version: **0.1.0**, the first formal release. The earlier `1.2.x` numbers were local prototype iterations of `@local/clip-temp` and are not part of this package's release history. The source is hosted at [alba-felix/dsh-clip-temp](https://github.com/alba-felix/dsh-clip-temp). The package is not yet published to the npm registry; install from a local clone in the meantime. This package does not replace your existing profile configuration.

## What it does

- Long **plain-text** pastes above the configurable threshold are saved as one TXT snapshot through the local DSH Host service.
- Pasted files and images are not intercepted; those continue to DSH's native attachment flow.
- The draft shows a capsule instead of the full text. Hover to preview; click to edit; `Ctrl+S` saves the edited file. The `×` on the capsule removes only that reference from the current draft and does not delete the TXT on disk.
- On send, the client pins the TXT first and serializes it as a DSH native file mention (`@path`, or `@"path with spaces"`). The sent message therefore keeps a file chip, and the model can read the file on demand.
- Unpinned snapshots are pruned to the newest `maxKeep` files. Pinned snapshots are excluded from that count and are never removed automatically.
- Everything stays on the local machine; the plugin makes no external network requests.

## Requirements and compatibility

| Item | Value |
|---|---|
| Host | DeepSeek Harness `0.3.0-rc.3` is the tested host |
| Declared DSH range | `>=0.3.0-rc.3 <1.0.0-0` |
| Node.js | `>=20` (zero third-party runtime dependencies) |
| Native DSH client dependency | `@deepseek-ai/dsh-client-ui-conversation` via the host client loader; not bundled or installed by this package |

The declared 0.x range is a compatibility statement, not a claim that every future DSH release has been tested. Re-run the compatibility and client regression checks when targeting a newer DSH release.

## Install

This is a package-root DSH bundle: the manifest declares `dsh.bundle.patch`, `dsh.client`, and `exports`, so DSH's plugin installer can add it without copying files into the profile by hand. Check that `dsh --version` meets the package's `engines.dsh` range first; `0.3.0-rc.3` is the tested CLI and host version.

### From npm (after publication)

```powershell
dsh plugin --profile web add dsh-clip-temp
```

`dsh-clip-temp` is not yet on the npm registry (as of 2026-12-18, `npm view dsh-clip-temp` returns 404). The command above is ready for the maintainer's publish step; it will work from npm only after the package is published.

### From a local clone (available now)

```powershell
git clone https://github.com/alba-felix/dsh-clip-temp.git
dsh plugin --profile web add .\dsh-clip-temp
```

On macOS/Linux, use the checkout path instead of `.\dsh-clip-temp` (for example, `dsh plugin --profile web add /path/to/dsh-clip-temp`). `dsh plugin` runs the install inside the selected profile and adds `dsh-clip-temp` to that profile's bundle list. A local path is installed as a `link:` dependency, so keep the clone in place and reload or restart DSH after installing. Replace `web` with another profile name if you target a different profile.

You can also point the DSH Plugin Manager's local-bundle install entry at the repository root. After installation, confirm that the plugin row appears and that the composer is available. If `dsh --version` is older than the package's minimum DSH version, update the CLI first, for example:

```powershell
npm install -g @deepseek-ai/dsh@0.3.0-rc.3
```

**Migrating from `@local/clip-temp`:** disable or remove the old local plugin before enabling this package. Both register the same paste handler; enabling both at once would double-interpret a paste. Existing snapshots and the old plugin's stored files are not migrated or deleted by installing this package.

Do not hand-edit the user's profile `cordis.patch.yml`; let DSH install and configure the bundle. Configuration belongs in the plugin or profile configuration managed by DSH, not in this repository's example patch.

## Usage

1. Paste plain text longer than the threshold (default 500 characters, measured with Unicode code points after trimming) into the composer.
2. A snapshot capsule appears. Hover for a preview, click the capsule to edit it, and use `Ctrl+S` to save.
3. Press the capsule's `×` to remove only that reference from the draft. The TXT remains on disk.
4. Send the message. The plugin pins the referenced files and writes native DSH file mentions into the outgoing message.

## Configuration

The package's `cordis.patch.yml` contains portable defaults only:

| Key | Default | Purpose |
|---|---|---|
| `threshold` | `500` | Minimum trimmed character count that triggers snapshot creation |
| `maxKeep` | `200` | Maximum number of unpinned TXT snapshots kept; pinned files do not count |
| `enabled` | `true` | Whether new snapshots may be created; existing snapshots remain readable and sendable when false |
| `rootDir` | empty | Optional user-configured root directory; empty means `os.tmpdir()` (Windows normally `%LOCALAPPDATA%\Temp`) |
| `dir` | empty | Optional relative subdirectory under `rootDir`; empty writes directly into it |

Paths are resolved at runtime per user. No developer-machine path is required, and mentions are generated from the actual snapshot location on each send.

## Storage and privacy

- Snapshot names use `clip-YYYYMMDD-HHmmss-<hash4>[-n].txt`.
- Labels and pinned names live beside snapshots in `.clip-temp-meta.json` (schema version 2).
- Pinned means exempt from this plugin's automatic `maxKeep` cleanup only. System temp cleaners may still remove files under `%TEMP%`; copy important snapshots elsewhere.
- Snapshots created by earlier plugin versions or custom locations stay where they were. This project does not move or delete them.
- No clipboard polling and no external network access; only local Host routes under `/api-clip-temp/*` are used.

## Repository layout

| Path | Role |
|---|---|
| `index.js` | Host half: snapshot writes, metadata, pin/prune, local HTTP routes |
| `client.js` | Web half: paste interception, draft capsule, editor, reference serialization |
| `cordis.patch.yml` | DSH bundle patch inserting the `dsh-clip-temp` plugin row |
| `locale/zh.json`, `locale/en.json` | Plugin Manager display title and description |
| `icon.svg` | Transparent clipboard icon |
| `docs/DETAIL.md` | Behavior, identifiers, routes, data model, verification details |
| `tests/smoke.mjs` | Isolated Host API smoke test, no third-party dependencies |
| `AGENTS.md` | Guidance for coding agents working on this repository |

## Development

```powershell
node --check index.js
node --check client.js
node tests/smoke.mjs
npm pack --dry-run
```

Changes that touch client/server integration need a DSH reload and live visual confirmation in addition to the automated checks. See `docs/DETAIL.md` for the stable internal identifiers and verification history.

## License

[MIT](LICENSE) © 2026 dsh-clip-temp contributors.
