# Changelog

All notable changes to this project are documented in this file.
The project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- `/list` now reads only the beginning of each snapshot for previews instead of loading entire large files, and `/update` uses the same Unicode code-point limit as `/create`.
- Raised the default paste threshold from 500 to 1,000 Unicode code points across the Host, client fallback, bundle configuration, and user documentation.
- Sent snapshot mentions now render as themed `@clip-*.txt` chips with a read-only hover/focus preview of the current TXT; ordinary `@file` mentions keep DSH's native behavior. Clicking a sent snapshot chip opens the TXT in the right sidebar with the native file context menu, and the hover preview stays open after the asynchronous content arrives instead of flashing and vanishing.

### Fixed

- The snapshot editor now focuses its textarea after the asynchronous read finishes, and edits made while a save is in flight keep the dirty state instead of being marked saved.
- Rewound drafts restore bare snapshot paths as capsules, and Backspace/Delete inside a bare snapshot path removes the whole path in one edit instead of walking through DSH's file-reference scan.

### Added

- Marketplace presentation assets: three UI screenshots under `assets/screenshots/`, included in the npm file list and linked from the README, with more formal package and locale descriptions.
- Host and client boundary tests for the 1,000-character default, plus a React + jsdom regression test for paste handling and sent snapshot preview interactions. Test-only devDependencies are pinned in the lockfile and excluded from the published package.

## [0.1.0] - 2026-12-18

First release of `dsh-clip-temp`.

### Added

- Standalone package-root bundle with formal manifest metadata: `dsh.manifestVersion`, package exports, publish file list, keywords, `license`, `publishConfig`, and documented Node requirement.
- Public GitHub repository metadata (`homepage`, `repository`, `bugs`) and README links to the source repository.
- Installation instructions for `dsh plugin --profile web add dsh-clip-temp` (once published to npm) and for a local clone path install; the local-path flow was verified in an isolated DSH `0.3.0-rc.3` profile, and the packed tarball was verified in a second isolated profile.
- Long plain-text paste interception with a configurable threshold, snapshot TXT files under the OS temporary directory, sidecar labels, pinned sends as native `@file` mentions, and `maxKeep` pruning of unpinned snapshots.
- Draft capsules with preview, editing, and `×` removal from the draft without deleting the TXT.
- The project README, repository development guide, MIT license, changelog, a zero-dependency Host smoke test, and a standalone transparent 36×36 clipboard icon.
