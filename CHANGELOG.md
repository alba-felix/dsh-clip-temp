# Changelog

All notable changes to this project are documented in this file.
The project follows [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-18

First formal release of `dsh-clip-temp`.

### Added

- Formal package manifest metadata: `dsh.manifestVersion`, package exports, publish file list, keywords, `license`, `publishConfig`, and documented Node requirement.
- Public GitHub repository metadata (`homepage`, `repository`, `bugs`) and README links to the source repository.
- Installation instructions for `dsh plugin --profile web add dsh-clip-temp` (once published to npm) and for a local clone path install; the local-path flow was verified in an isolated DSH `0.3.0-rc.3` profile, and the packed tarball was verified in a second isolated profile (npm publication itself is still pending).
- The project README, repository development guide, MIT license, changelog, and a zero-dependency Host smoke test.
- A standalone transparent 36×36 clipboard icon.

### Changed

- Moved the plugin from the desktop profile's private `@local/clip-temp` folder into the standalone `dsh-clip-temp` package.
- Renamed the public DSH identifiers to the package name: Host export `name`, web `__ModuleLoader__` module id, plugin `name`, and the `conversation.input.overlay` slot id.

### Preserved

- HTTP route prefix `/api-clip-temp/*`, saved snapshot names, `.clip-temp-meta.json`, the internal reference source `clip-temp`, and CSS hooks stay unchanged so existing snapshots and data formats remain valid.
- Long pasted text is stored in the OS temporary directory by default, removed from a draft only by the capsule `×` (the TXT stays on disk), and pinned when the draft is sent.

### Pre-release prototype history

The project was prototyped locally as `@local/clip-temp` under `1.2.x`; those prototype iteration numbers do not belong to the formal `dsh-clip-temp` SemVer line.

#### Prototype 1.2.4

- Default storage changed to `os.tmpdir()`; `dir` defaults to empty and `rootDir` remains optional.
- Existing snapshots are not moved or deleted.

#### Prototype 1.2.3

- Removed the machine-specific default `rootDir` from the package configuration so other users can install the plugin without editing code.
- Added a wider compatibility declaration: `>=0.3.0-rc.3 <1.0.0-0`.

#### Earlier prototype

- Draft capsules with preview, editing, `×` removal from the draft without deleting the file, pinned sends as native `@file` mentions, sidecar labels, and `maxKeep` cleanup of unpinned snapshots.
