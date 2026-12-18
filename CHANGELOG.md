# Changelog

All notable changes to this project are documented in this file.
The project follows [Semantic Versioning](https://semver.org/).

## [1.2.5] - 2026-12-18

### Changed

- Moved the plugin from the desktop profile's private `@local/clip-temp` folder into the standalone `dsh-clip-temp` package.
- Renamed the public DSH identifiers to the package name: Host export `name`, web `__ModuleLoader__` module id, plugin `name`, and the `conversation.input.overlay` slot id.
- Added the formal package manifest metadata: `dsh.manifestVersion`, package exports, publish file list, keywords, `license`, `publishConfig`, and documented Node requirement.
- Added the project README, repository development guide, MIT license, changelog, and a zero-dependency Host smoke test.
- Refined the plugin icon to a standalone transparent 36×36 clipboard glyph.

### Preserved

- HTTP route prefix `/api-clip-temp/*`, saved snapshot names, `.clip-temp-meta.json`, the internal reference source `clip-temp`, and CSS hooks stay unchanged so existing snapshots and data formats remain valid.
- Behavior from 1.2.4: long pasted text is stored in the OS temporary directory by default, removed from a draft only by the capsule `×` (the TXT stays on disk), and pinned when the draft is sent.

## [1.2.4] - 2026-12-18

- Default storage changed to `os.tmpdir()`; `dir` defaults to empty and `rootDir` remains optional.
- Existing snapshots are not moved or deleted.

## [1.2.3] - 2026-12-18

- Removed the machine-specific default `rootDir` from the package configuration so other users can install the plugin without editing code.
- Added a wider compatibility declaration: `>=0.3.0-rc.3 <1.0.0-0`.

## Earlier releases

- Draft capsules with preview, editing, `×` removal from the draft without deleting the file, pinned sends as native `@file` mentions, sidecar labels, and `maxKeep` cleanup of unpinned snapshots.
