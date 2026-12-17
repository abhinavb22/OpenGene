# OpenGene

An open-source gene viewer, primer designer and cloning simulator for Mac,
Windows and Linux — a ground-up alternative to SnapGene. Rust core, Tauri 2
shell, React 19 + TypeScript interface.

## Layout

| Path | What is there |
| --- | --- |
| `crates/opengene-core` | the sequence core: `model.rs`, `location.rs`, `ops.rs`, `align.rs`, and `io/` (GenBank read and write, FASTA, AB1) |
| `app/src` | the interface: `App.tsx`, `store.ts` (zustand), `api.ts` (the only bridge to Rust), `components/`, `lib/` (pure logic, each file beside its `.test.ts`) |
| `app/src-tauri` | the desktop shell, crate `opengene`: `lib.rs` (windows, menus, commands) and `web.rs` (the only route to the network) |
| `sample/` | the files to test with — `YH3VWY_1_sample_1.gbk` (6,463 bp, circular, two saved primers) is the usual one |
| `scripts/` | one-off Python that generates data files; not part of the build |

## Commands

```bash
cd app && npx vitest run          # 400 tests, 38 files
cd app && npx tsc --noEmit        # types
cargo clippy -q --workspace --all-targets
cargo test -q --workspace         # 50 tests
```

Build and relaunch the desktop app after anything that touches the interface:

```bash
cd app && npm run tauri build -- --bundles app
pkill -f "OpenGene.app/Contents/MacOS/opengene"
open -a "$PWD/target/release/bundle/macos/OpenGene.app" sample/YH3VWY_1_sample_1.gbk
```

Only ever stop OpenGene processes, by that exact pattern.

## House rules

- **This folder is not a git repository and there are no backups.** Every edit
  is final: read before replacing, and change one thing at a time.
- **Check the built desktop app, never the browser preview.** The interface
  runs in WebKit and renders differently; the preview proves nothing. Build,
  relaunch, and ask the user to look — they do the visual check themselves.
- **Never run prettier on this repo.** It reformatted `SequenceView.tsx`
  destructively once.
- Work through Bash where it can do the job: `sed -n 40,90p file` to read a
  slice, `grep -n` to find one, and a Python heredoc to patch. Patch scripts
  assert `s.count(old) == 1` before replacing, so a silent miss is impossible.
  Loading whole files is the main thing that runs up usage.
- Keep the README current: it is the user-facing manual, and every feature
  here has a section in it.

## Things that bite

- **zustand selectors must return stable values.** A selector that builds a
  fresh object or array each call loops forever ("Maximum update depth
  exceeded"), `useShallow` included. Select `s.docs.map(d => d.id)` and the
  records as two selectors, then `useMemo` what you need from them.
- Workspace document ids are **numbers**; `Catalogue.sequences[].id` is a
  **string**. Convert with `String(d.id)`.
- Window kind comes from the label: `main` / `seq-N` are sequence windows,
  `workspace-N` a workspace, and `features`, `primers`, `settings` the side
  windows.
- There is **no Tauri fs plugin**: all file reading and writing goes through
  the app's own Rust commands in `lib.rs`.
- WebKit ignores `dominant-baseline`; use `dy="0.35em"` on SVG text.
- jsdom has no layout, so the tests say nothing about width, overlap or
  stacking. Anything positional has to be looked at in the built app.
- Test fixtures built from a random sequence grow stray restriction sites.
  For digest tests use site-free filler such as `"ACGTTGCA".repeat(n)`.

## Naming

Products are named by what made them, and the interface relies on it:
`PCR_<template>`, then `<name>_<site1>_<site2>_cut` for a cut product, and
`Plasmid-<name>_<site1>_<site2>_cut` for a cut plasmid.
