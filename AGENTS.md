# dsh-clip-temp repository guide

## What this is

This is a standalone package-root DSH plugin bundle. DSH loads the Host half from `exports["."]` (`./index.js`) and the web half from `exports["./client"]` (`./client.js`). There is no build step and no third-party runtime dependency.

- `package.json` is the bundle manifest: name `dsh-clip-temp`, version, `dsh.bundle.patch`, `dsh.client`, exports, files, and `engines.dsh`.
- `cordis.patch.yml` is the bundle's own injection into DSH. Never have plugin code rewrite the user's profile `cordis.patch.yml`; installation/configuration belongs to DSH.
- `locale/en.json` and `locale/zh.json` supply Plugin Manager display metadata. `icon.svg` is intentionally transparent with a 36×36 viewBox.

## File map

| File | Responsibility |
|---|---|
| `index.js` | Host plugin: `export const name`, `apply(ctx, config)`, snapshot writes, metadata, pin/prune, local HTTP routes |
| `client.js` | Web plugin: `window.__ModuleLoader__.load` factory, paste bridge, capsule overlay, editor, native file mention codec |
| `cordis.patch.yml` | Bundle patch inserting row `dsh-clip-temp` |
| `docs/DETAIL.md` | Behavior, identifiers, routes, data model, compatibility and verification record |
| `locale/*.json` | Chinese and English display metadata |
| `icon.svg` | Plugin icon |
| `assets/screenshots/` | Marketplace and README UI screenshots |
| `tests/smoke.mjs` | Bounded, isolated Host API smoke test |
| `tests/client.mjs` | Client rule/slot registration and cleanup checks with a minimal Host stand-in |
| `tests/ui.mjs` | jsdom + React interaction checks for the paste boundary and sent snapshot preview |
| `README.md`, `CHANGELOG.md`, `LICENSE` | User docs, release notes, MIT license |

## Invariants

- Preserve `engines.dsh` on every release. Current declaration is `>=0.3.0-rc.3 <1.0.0-0`; tested host is `0.3.0-rc.3`. Re-run official compatibility evaluation and client regression before claiming a newer host works.
- Public DSH ids are `dsh-clip-temp`: package name, Host `name`, browser module id and plugin `name`, slot id, and Cordis row id.
- Do not casually rename the persisted/data identifiers: `/api-clip-temp/*`, `clip-*.txt`, `.clip-temp-meta.json`, the reference source `clip-temp`, and CSS/effect tags. Changing them risks old snapshots, drafts, or stored references.
- Intercept only plain long text. Pasted files and images must stay on DSH's native attachment path.
- `serialize` must call `/api-clip-temp/pin` first and return the Host-provided mention. Never fall back to inlining the full text or to an unpinned path.
- `maxKeep` counts only unpinned snapshots. A file referenced by a sent message must never be deleted by automatic pruning.
- Leaving a draft capsule via `×` does not delete the TXT. The `×` removes one reference node and one separator space without replacing the rest of the draft.
- Keep the package portable: no developer-machine root in the bundle config, no bundled dependencies, no external network calls. Runtime `rootDir` defaults to `os.tmpdir()` and `dir` defaults to empty.
- Keep both installation forms working: DSH CLI `dsh plugin --profile <name> add <local checkout>` (package-root `link:` dependency) and, once published by the maintainer, `dsh plugin --profile <name> add dsh-clip-temp` from npm. Keep runtime files in the `files`/`exports` manifest and never require install scripts or manual profile edits.
- The authoritative copy is this repository; do not maintain or edit copies under DSH profile folders.
- When editing `client.js`, keep the factory free of top-level transforms: the host's module loader injects the browser-side dependencies.

## Checks before committing

```powershell
node --check index.js
node --check client.js
node tests/smoke.mjs
node tests/client.mjs
npm pack --dry-run
```

For client changes, also run `npm ci` and `node tests/ui.mjs`. The UI test requires Node 20+ and the pinned devDependencies; the browser still receives React and ReactDOM from DSH. The tests mock the Host and clean their own temp directories; they are not a substitute for a live DSH reload. Any UI or client change should also be inspected in the running DSH instance (icon, composer paste, capsule removal, editing and sent mention chip/preview) where the environment permits.

Update `docs/DETAIL.md` and `CHANGELOG.md` when behavior, manifest fields, compatibility, or data formats change. Keep the README user-facing and the DETAIL file implementation-focused.
