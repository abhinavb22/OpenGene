Do not read more than what is needed. Batch commands whenever possible without breaking things. When re-reading the same code, object, or item, more than twice warn me. Sometimes I ask a tangential question so just answer that without re-reading the entire chat.  Do not run all tests for changes that dont require it. If I ask you to move a button, there is no point testing if PCR works. Only override this if I explicitly ask you to test. Ask questions if needed.

# OpenGene

Gene viewer, primer designer and cloning simulator. Rust core, Tauri 2 shell,
React 19 + TypeScript interface.

## Layout

- `crates/opengene-core` — the sequence core: `model.rs`, `location.rs`,
  `ops.rs`, `align.rs`, `io/` (GenBank read and write, FASTA, AB1).
- `app/src` — the interface. `api.ts` is the only bridge to Rust, `store.ts`
  is zustand, `lib/` is pure logic with its `.test.ts` beside each file.
- `app/src-tauri` — the desktop shell, crate `opengene`: `lib.rs` (windows,
  menus, commands), `web.rs` (the only route to the network).
- `sample/` — test files; `YH3VWY_1_sample_1.gbk` (6,463 bp, circular, two
  saved primers) is the usual one.

## Commands

```bash
cd app && npx vitest run
cd app && npx tsc --noEmit
cargo clippy -q --workspace --all-targets
cargo test -q --workspace
```

Build and relaunch the test app after anything that touches the interface:

```bash
scripts/test-build.sh
```

It makes "OpenGene Test" (purple icon, own settings, no updater), separate from
the user's installed `/Applications/OpenGene.app`. Never stop the installed
one: only ever stop processes matching
`OpenGene Test.app/Contents/MacOS/opengene`.

Publish a version (public: installed copies are offered it) from a clean,
committed tree, only when the user asks:

```bash
scripts/release.sh          # or: minor, major
```

## Rules

- **Check the built desktop app, never the browser preview.** The interface
  runs in WebKit and renders differently. Build, relaunch, and ask the user to
  look — they do the visual check themselves.
- **Never run prettier on this repo.** It reformatted `SequenceView.tsx`
  destructively once.
- Simply append new features to README, will be organized later. Do not read the README everytime a change is made.

## Things that bite

- **zustand selectors must return stable values.** One that builds a fresh
  object or array each call loops forever ("Maximum update depth exceeded"),
  `useShallow` included. Select `s.docs.map(d => d.id)` and the records as two
  selectors, then `useMemo` what you need from them.
- Workspace document ids are **numbers**; `Catalogue.sequences[].id` is a
  **string**. Convert with `String(d.id)`.
- Window kind comes from the label: `main` / `seq-N` are sequence windows,
  `workspace-N` a project space (the interface says "project space", the code still
  says workspace), and `features`, `primers`, `settings` the side
  windows.
- There is **no Tauri fs plugin**: all file reading and writing goes through
  the app's own Rust commands in `lib.rs`.
- WebKit ignores `dominant-baseline`; use `dy="0.35em"` on SVG text.
- jsdom has no layout, so the tests say nothing about width, overlap or
  stacking. Anything positional has to be looked at in the built app.
- Test fixtures built from a random sequence grow stray restriction sites. For
  digest tests use site-free filler such as `"ACGTTGCA".repeat(n)`.

## Naming

Products are named by what made them, and the interface relies on it:
`PCR_<template>`, then `<name>_<site1>_<site2>_cut` for a cut product, and
`Plasmid-<name>_<site1>_<site2>_cut` for a cut plasmid.
