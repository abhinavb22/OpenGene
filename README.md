# OpenGene

This is an open-source app built entirely with Claude. I have no coding experience
in RUST or Typescript. I have used Serial Cloner for years to design my cloning 
experiments but I hate its UI. Also it does not run on Mac. 
I love the SnapGene UI but its not so useful without its paid features. My vision 
for this app is to have a very user friendly interface similar to SnapGene, but 
have all of the functionalities as Serial Cloner and make it fully free and open-sourced.

The design choices and features are entirely mine and I do
manually check if it works correctly. 

The following info is written by Claude:

An open-source, cross-platform sequence viewer, primer designer and cloning
simulator, built from scratch. Runs on macOS, Windows and Linux.

**Status:** early. Opens GenBank, FASTA and AB1 trace files and shows a linked
sequence view, circular plasmid map and chromatogram.

## Layout

```
crates/opengene-core/   Rust: sequence model, GenBank/FASTA/AB1 readers, alignment, sequence operations
app/src-tauri/          Rust: desktop shell (window, menus, file opening)
app/src/                TypeScript + React: the interface
  lib/                  pure layout maths (map geometry, label placement, sequence rows)
  components/           PlasmidMap, SequenceView, FeaturesWindow, SideTools, …
app/dev-fixtures/       sample record pre-parsed to JSON, for browser-only UI work
app/src-tauri/app-icon.svg  the app's icon: the plasmid from the start page
sample/                 example files (a whole-plasmid sequencing result and two Sanger traces)
scripts/                build-time data, and make_sample_trace.py: writes an .ab1 from a GenBank file
```

Coordinates are 0-based and end-exclusive everywhere in code; they are shown
1-based to people.

## Developing

You need Rust and Node.js (`brew install rust node` on macOS). On Linux, also
install Tauri's system packages: https://tauri.app/start/prerequisites/

```bash
cd app
npm install
npm run tauri dev        # run the desktop app with live reload
npm run tauri build      # build an installable app
```

Tests:

```bash
cargo test                       # Rust core
cd app && npm test               # interface layout maths
cd app && npm run typecheck
```

Working on the interface only: `cd app && npm run dev`, then open
http://localhost:1420 and click "Load the sample plasmid". The browser has no
Rust core, so it uses `dev-fixtures/sample_1.json`. Regenerate it with:

```bash
cargo run -p opengene-core --example dump -- sample/YH3VWY_1_sample_1.gbk > app/dev-fixtures/sample_1.json
```

## Shortcuts

| Keys | Action |
|---|---|
| ⌘O | Open a file (or drag one onto the window) |
| ⌘1 / ⌘2 / ⌘3 | Map / Sequence / Trace view (Trace appears once there is one) |
| ⌘T | Add a feature from the selection or a typed range (Features → Add Feature…) |
| ⌘⇧P | Add a primer over the selection (Primers → Add Primer…) |
| ⌘⇧R | Primers window: every primer in the file |
| ⌘⇧M | Simulate PCR (Cloning → Simulate PCR…) |
| ⌘⇧D | Digest with restriction enzymes (Cloning → Digest…) |
| ⌘⇧L | Ligate fragments (Cloning → Ligate…) |
| ⌘⇧T | Put a Sanger read on the sequence (Features → Add Trace…) |
| ⌘⇧E | The workflow, in a project space window (Cloning → Workflow) |
| ⌘⇧I | Fetch a gene from a database (File → Import…) |
| ⌘, | Settings (plasmid layout, step files, Tm calculator) |
| Double-click a primer | Edit it: name, range, direction, 5′ extra bases |
| ⌘S / ⌘⇧S | Save as GenBank / Save As… |
| Double-click a feature | Edit it: name, type, range, direction, colour, translation |
| ⌘⇧F | Features window (Features → Show All Features) |
| ⌘A | Select the whole sequence |
| Edit → Reverse Complement | Read the whole sequence the other way round |
| Edit → Set Origin Here | Number a plasmid from the cursor |
| ⌘C | Copy the selected top strand (Edit → Copy Top Strand) |
| ⌘⇧C | Copy the bottom strand, 5′→3′ (reverse complement) |
| ⌘⌥C | Copy the protein: selected amino acids, else the selected CDS, else the selected DNA translated |
| Click / drag amino acids | Select their codons in the DNA |
| ⌘+ / ⌘− | Larger / smaller sequence text: 8, 11 (default), 15, 20 or 24 px (also the slider in the Sequence toolbar). The letters keep that size; a row holds as many whole groups of ten as reach across the pane, so narrowing the window shortens the rows instead of shrinking the text |

### Windows

There are two kinds of window:

- **Sequence windows** show one sequence. Opening a file (File → Open…, Finder, dropping a file) gives it a
  sequence window of its own; an empty window takes the first file.
- **Project space windows** hold several sequences, listed on the right (fold the list away with its tab), in 1–4
  panes, never more than two side by side (3 = one tall pane and two stacked, 4 = two by two). Each pane keeps its
  own view, selection and settings; menus and shortcuts act on the pane you clicked last. Click a sequence in the
  list to show it there, or drag it onto any pane. File → New Project Space (⌘⇧N) opens an empty one.

**Add to Project Space** in a sequence window asks where to send the sequence (with any feature edits): one of the
open project spaces, or a new one. The menu always holds a box to name a new one, whether or not any are open —
type a name and press Return. **+ New Project Space** takes whatever is in the box, or names it for you: *New Project Space 1*, then
*New Project Space 2*, counting past the ones already open. The name becomes the window's title.

### The overview strip

Under the bases, the sequence view keeps a thin strip holding the whole sequence on one line: the map's features
and the primers laid out flat, with the selection through them and a box around the part on screen. Click
anywhere on it to jump there, or drag along it to scrub; the box follows as you scroll. Clicking a feature or a
primer selects it, and hovering names it. Features that overlap stack into at most three lanes, so the strip
stays 30–46 px tall. Cut sites are left off it: it is for moving about, and the bases themselves name the
enzymes.

### Primers

Select the bases a primer should anneal to, then **Primers → Add Primer…** (⌘⇧P) or the **+** beside the primer
tool on the left. The dialog starts from the selection, but the whole primer can be typed or pasted — overhang
and all — whether or not anything is selected.

However the sequence gets there, OpenGene works out where it anneals: the longest run at the **3′ end** that
matches the sequence, on either strand, which also settles the primer's direction. Anything before that run is
the 5′ overhang: a restriction site, an overlap for assembly, a tag. At least 10 bases must match, or the primer
is refused — a shorter 3′ end will not prime. If that run is found in more than one place, the dialog lists the
sites and asks which one you mean, and warns that PCR may give non-specific products.

Typing an **Anneals from … to** range takes the annealing part from the sequence again and keeps the overhang,
which is the quickest way to shift a primer along the template. The sequence box is plain text while you type
in it and marks the overhang off from the annealing part once you leave it; alongside are the primer's length,
overhang, GC and Tm.

A primer is drawn as its own bases, letter by letter, on a coloured strip over the sequence it anneals to:
forward primers above the top strand, reverse primers right below it, each reading 5′→3′ along its own strand.
The strip comes to a point at the 3′ end, where extension starts. The 5′ tail does not anneal, so it steps away
from the DNA and is drawn in grey, joined to the rest of the primer by a slanted band. On the map they are a ring inside the backbone. Click one to select the DNA under
it, double-click to edit or delete it.

**Primers → Show All Primers** (⌘⇧R) lists every primer in the file with its sequence, length, Tm, GC, direction
and position. Clicking a row selects that primer in the sequence; double-clicking opens it for editing. A primer
whose bases no longer match the sequence under it is marked ⚠.

### Melting temperatures

A Tm is only as good as the buffer it assumes, so **Tm calculator** picks which one answers. It is set in
**Settings** (⌘,) under *Primers*, and can be changed on the spot in the primer dialog or under the primer
list — the one choice applies everywhere and is remembered:

- **NEB**, through their public [Tm Calculator API](https://tmapi.neb.com/), for any of their PCR products.
  The number is NEB's own, for that polymerase and buffer at the primer concentration given, so it matches what
  [tmcalculator.neb.com](https://tmcalculator.neb.com/) would tell you. Choose a forward and a reverse primer
  under the primer list and NEB also gives the **annealing temperature** to run the PCR at, by that product's
  own rule. This sends the primer sequences — and nothing else: no name, no file, no e-mail address — to NEB
  over the network, so it needs a connection. Answers are cached, and typing waits for a pause before asking.
- **OpenGene**, nearest-neighbour (SantaLucia 1998) at 0.5 µM primer and 50 mM Na⁺, worked out here. Nothing
  leaves the machine, and it is what gets shown if NEB cannot be reached.

A primer with a 5′ overhang has two melting temperatures, and OpenGene shows both: **Tm (anneals)** for the
part that pairs with the template, which is what the first cycles see, and **Tm (whole)** for the whole oligo,
which is what anneals once the overhang has been copied into the product. The annealing temperature is given the
same way — run the first few cycles at the lower one, the rest at the higher. Pasting such a primer into NEB's
own page gives only the second number, because the page is handed the whole sequence.

The product list is bundled from NEB's own (`scripts/build_neb_products.py` refreshes it).

### Simulating a PCR

**Cloning → Simulate PCR…** (⌘⇧M) takes a template and two primers from the sequences open in the window and
makes the fragment they amplify. Primers are pooled across every sequence in the window, so the oligos can live
in one file and the template in another — which is what a project space is for.

The product runs from the forward primer's 5′ end rightwards to the reverse primer's, round the origin of a
plasmid if that is the way they face, and it carries:

- both **overhangs**, which is the point of them — the restriction site or assembly overlap only exists in the
  product, not in the template;
- the template's **features**, moved to their new positions, with anything the primers cut through marked
  partial (`<1..200`) the way GenBank writes it;
- both **primers**, sitting at the ends of the fragment.

The dialog gives the product's length, how much of it is template, how many bases the primers added, how many
features came through, and the annealing temperature for the pair. If a primer anneals in more than one place
it lists every product and says a real PCR would give a mixture. If the primers face away from each other on a
linear template, there is no product and it says so.

The fragment opens in a **new sequence window** with no file behind it: ⌘S asks where to save it.

### How a plasmid is laid out

A plasmid is usually drawn starting at its origin of replication, reading forwards, and OpenGene can put it
that way as it opens: if the file has an **ori** — a `rep_origin` feature, or one labelled `ori`, `oriV`, `ColE1`,
`origin of replication` and the like — the sequence is numbered from that base, and a plasmid whose ori sits on
the bottom strand is reverse complemented first. Features, primers and the selection all move with it, and a
feature that ends up across the origin is written as a join.

Both steps are switches in **Settings → Sequences → Plasmid layout** (⌘,), off to start with:

| Setting | What it does |
| --- | --- |
| Number plasmids from the origin of replication | The ori's first base becomes position 1 |
| Turn plasmids so the ori reads forwards | A plasmid with a reverse ori is flipped as it opens |

With both off, a file opens exactly as it was written. A sequence that was moved about counts as changed —
the dot by its name — so the file on disk is untouched until you save it.

### Reversing and renumbering

**Edit → Reverse Complement** reads the whole sequence the other way round: the bottom strand becomes the top
one. Features and primers swap strands and move to their mirrored positions, the pieces of a join keep their
reading order, and `<`/`>` partial marks swap ends. A primer's own oligo is left alone — it is the same oligo,
it just anneals to the other strand now.

**Edit → Set Origin Here** numbers a plasmid from the base the cursor is on, so that base becomes position 1.
Everything on the sequence moves with it, and a feature that now runs across the origin is written as a join of
its two pieces, the way GenBank does it. It needs a circular sequence and a place to start from; without either
it says so in the status bar.

Neither is saved until you save: both mark the sequence as changed.

### Digesting

**Cloning → Digest…** (⌘⇧D) cuts one of the window's sequences with one or more enzymes. The chooser offers only
the enzymes that actually cut it, the rarest cutters first, with their site and how many times they cut; search
by name to narrow the list.

A circular sequence with *n* cuts gives *n* fragments — one cut gives a single linear fragment, the plasmid
opened up. A linear one gives *n* + 1, the two outer fragments keeping the ends they already had. Each fragment
shows its length, the ends it was cut with (`EcoRI, 5′ AATT` / `BamHI, 5′ GATC`, or `blunt`), where it came
from, and how many features it carries; hovering the ends spells out which strand carries the overhang.

Tick the fragments you want and **Keep** puts them in the project space beside the sequence they came from, ready to
ligate. Each one remembers its ends for as long as the app is open — GenBank has nowhere to write an overhang,
so saving a fragment and reading it back gives you a plain linear sequence. In a plain sequence window, with no
project space to hold them, the fragments open in windows of their own instead.

### Ligating

**Cloning → Ligate…** (⌘⇧L) joins fragments back together. Add the fragments from the window's sequences — up to
six — and every arrangement whose ends all anneal is worked out, circles first, since a circle is usually the
point. Each one says whether it is circular or linear, how long it is, and the order the fragments go in, with
any fragment that had to be turned over marked *(flipped)*.

Two ends anneal when they are the same kind of end over the same bases: a 5′ `AATT` fits another 5′ `AATT`
whatever enzyme left it, so EcoRI and MfeI ends go together, while a 5′ and a 3′ overhang over the same bases do
not. Blunt ends join any other blunt end, and a sequence with no recorded ends — anything that was not cut here
— counts as blunt at both ends.

A feature the enzymes cut in two is whole again when its pieces come back together: the partial halves are
joined and the `<`/`>` marks dropped. The product opens in a **new sequence window**.

### Workflows

A whole cloning design, as steps that feed one another. A project space window
keeps its workflows in the list on the right, above its sequences. The box
there takes a name — leave it empty and the workflow is called *Workflow 1*,
then *Workflow 2* — and **+ New workflow** starts it. Clicking a workflow shows
it, double-clicking its name renames it, and clicking a sequence goes back to
the panes. The project space's own name stands at the top of the list and is
renamed the same way, which retitles the window. **Cloning → Workflow (⌘⇧E)** shows the one being
worked on, starting the first if there is none. It is the one place the pieces
join up, so the design can be checked before anything is made at the bench.

The toolbar's **Run PCR**, **Digest** and **Ligate** open the dialogs of those
names, which work on the sequences in the window on their own, outside any
workflow.

Four kinds of step:

| Step | Takes | Does |
| --- | --- | --- |
| Sequence | nothing | stands for one of the sequences open in the window: where a design starts |
| PCR | one sequence | amplifies it with a forward and a reverse primer, chosen from every primer in the window |
| Digest | one sequence | cuts it with one or more enzymes and carries one fragment on |
| Ligate | two or more fragments (or one, to close a circle) | joins them and carries one molecule on |

Steps are added from the **+** buttons on the workflow itself, not from a list at
the top. The lone + on the first level adds a sequence — that is where every
design starts, and the only thing that + does. Every card then carries one on
its right: press it, pick **PCR**, **Digest** or **Ligate**, and the new step
hangs off that card with the card's product already feeding it. Press the same
card's + twice to send one sequence down two branches. A sequence is never
offered there, since one sequence cannot be added to another.

A PCR has one template and a digest one sequence to cut, so neither is offered
a second; only a ligation asks for more, through **Take from…** on its card,
which is how it is given its second and third fragment. A step cannot be fed
from anything downstream of it, so a workflow cannot be wired into a loop by
accident.

A workflow reads left to right: a step stands one column right of whatever feeds
it, with the line running out of its + into the next card.

**Fragments are numbered by size, biggest first.** A digest step asks for a
number: 1 is the biggest fragment, 2 the next, and so on, whatever order they
come off the sequence in and wherever the origin happens to sit. Nothing is
worked out in advance — the cut is made when the workflow runs, and the picker
then lists what there is (`1 · 406 bp · EcoRI / BamHI`), so the number can be
set before the fragments exist and checked after. A ligation numbers its
molecules the same way, circles first.

A workflow runs itself as you build it, and every step says what it made or why
it could not:

- a step with nothing feeding it, or fed more sequences than it takes;
- primers that make no product on that template, or make several;
- enzymes that do not cut, or cut a plasmid only once so that nothing comes
  apart;
- a fragment number that does not exist (`There are only 2 fragments; this step
  wants number 5`);
- fragments whose ends do not anneal to one another;
- steps that feed one another in a loop.

A step whose input failed is marked *waiting* rather than broken, so one
mistake does not light up the whole workflow, and the bar at the top counts what
cannot run: `1 step cannot run, and 1 waiting on it`. When everything runs it
says what the design makes instead — `Runs through: pTest_EcoRI_BamHI_cut
(406 bp)`. **Open** on any step puts what it made into the project space as a
sequence of its own, to look at properly.

**Save…** writes the whole scheme out as one Markdown page — the same kind of
document as a process file, built all at once from a design rather than a step
at a time. It opens with a table of the steps and the workflow itself as a
[Mermaid](https://mermaid.js.org) diagram (GitHub, Obsidian and most Markdown
editors draw it; anywhere else it still reads as a list of arrows), then gives
every step in full: what feeds it, the choices made in it, the fragments it
had to choose between, the features carried through, and the sequences — each
one written out once, with later steps pointing back. `sample/cloning-plan.md`
is one: the Coa4 insert amplified off the sample plasmid, both cut with BamHI
and SacI, and ligated back into a 5,651 bp circle.

Saving as **`.json`** instead writes the design as data (`sample/cloning-plan.json`): every step with its id, its
inputs, and the choices made in it — the primer names, the enzymes, the fragment number — then what each step
made and what it chose between, and the sequence of what the design ends with. Sequences in between are named
and measured but not copied: re-running the design makes them again, and a plan carrying five copies of a
plasmid is no use to anyone.

A workflow lives in the window while it is open; nothing reads a saved plan back in yet.

### What things are called

Names say what was done, in order, so a name is a history:

| Made by | Called |
| --- | --- |
| PCR | `PCR_` and the template: `PCR_pUC19` |
| Cutting a plasmid | the plasmid, the two enzymes at the fragment's ends, then `cut`: `pUC19_EcoRI_BamHI_cut` |
| Cutting a PCR product | the same, keeping the `PCR_`: `PCR_pUC19_EcoRI_BamHI_cut` |
| Ligating | the fragments that went in, joined by `_` |

An end the sequence already had, rather than one an enzyme made, is written `end` — so the left-hand piece of a
linear digest is `pUC19_end_EcoRI_cut`. Two fragments that would end up with the same name are numbered apart
(`…_cut_2`). Names are trimmed to what a GenBank LOCUS line can hold.

### Keeping a record of a step

Tick **Save this step** in the PCR, Digest or Ligate dialog — or set it once in **Settings → Sequences →
Cloning** — and running the step asks where to write a record beside your sequences.

**Markdown by default**, so the record is a page you can read, keep in a lab notebook or paste into a message:
what was done in a sentence, the template and primers in a table, where each primer annealed, the features the
product carries, its sequence in numbered blocks, and the longer sequences folded away at the end. The ends of a
cut fragment are written out too (`BamHI, 5′ GATC / SacI, 3′ AGCT`). `sample/PCR_sample_1.md`,
`sample/sample_1_BamHI_SacI_digest.md` and `sample/sample_1_ligation.md` are real ones, made from the sample
plasmid.

### One process file for the whole scheme

A cloning is a run of steps, not a pile of files. Tick **Put them all in one process file** in **Settings →
Sequences → Cloning** and point it at a `.md`: from then on each PCR, digest and ligation is added to the end of
that one document as it runs, numbered in order, with everything it did. No save dialog each time — the toggle in
the dialog says where the step is going (*Add to Coa4 into sample_1*). **New file…** starts a fresh one;
**Add to another…** carries on with a document that is already there, picking up from the step it ends at.

A sequence is written out once: a step that takes in something an earlier step already holds says so
(`- **Sequence cut** PCR_sample_1 — 284 bp, linear, written out in step 2`) rather than repeating 6 kb of bases.
`sample/cloning-process.md` is four steps grown that way.

The save dialog still offers **JSON** — choose that extension and the same step is written as data instead, for
a script to read (`sample/PCR_sample_1.json` beside the Markdown one):

```json
{
  "format": "opengene.step",
  "version": 1,
  "kind": "pcr",
  "name": "PCR_pUC19",
  "summary": "PCR on pUC19 with f1 and r1",
  "created": "2026-12-14T09:12:03.918Z",
  "template": { "name": "pUC19", "length": 2686, "topology": "circular", "sequence": "TCGCGCGTTT…" },
  "primers": [{ "name": "f1", "sequence": "CCGGAATTC…", "strand": "forward", "bindsAt": { "start": 121, "end": 142 } }],
  "product": {
    "name": "PCR_pUC19", "length": 309, "topology": "linear", "sequence": "CCGGAATTC…",
    "features": [{ "label": "AmpR", "kind": "CDS", "strand": "forward", "spans": [{ "start": 31, "end": 180, "partial": true }] }]
  }
}
```

A digest writes the sequence it cut, the enzymes and the fragments you kept; a ligation writes the fragments
that went in and the molecule that came out. **Features are only recorded for the product** — the thing you
made — with 1-based ranges and a `partial` flag where an enzyme or a primer cut through. Positions follow
GenBank, so the file reads on its own, without OpenGene.

### Fetching a gene from a database

**File → Import… (⌘⇧I)** fetches a gene straight from a sequence database.
Pick the database, type a name, and press **Look up**.

For **SGD** (the *Saccharomyces* Genome Database) a gene can be named any of
three ways, and case does not matter: a gene name (`ACT1`), a systematic name
(`YFL039C`) or an SGDID (`S000001855`). Old names work too — `ABY1` finds
ACT1 — as do the names tRNA genes go by, like `tP(UGG)A`.

Looking up fetches only what is needed to show you what was found: the names,
what kind of gene it is, what else it has been called, what it does, and how
long each sequence is and where it sits. Nothing is written until you press
**Download**, so a wrong hit costs nothing.

Four sequences can be ticked, each written as a FASTA file:

| | What it is |
| --- | --- |
| **Genomic DNA ± 1 kb** | the gene with a kilobase either side: promoter, terminator, room for primers — *ticked by default* |
| Genomic DNA | the gene as it sits on the chromosome, introns and all |
| Coding sequence | the exons, spliced together |
| Protein | the amino acids it codes for |

One that the gene does not have — a tRNA gene has no protein — is greyed out
and says so. The reference strain's copy is the one taken (S288C for yeast),
whichever other strains the database holds.

Each file opens with a line saying what it is, so the sequence can be
recognised wherever it ends up — ending in the day it was fetched, since the
database moves on and the file does not:

```text
>YLR218C | COA4 | SGDID:S000004208 | Genomic DNA ± 1 kb | Chromosome XII 572,466–574,918, reverse | 2,453 bp | S288C | 2026-12-16
```

The first word is the name the app gives the sequence when it opens it.

The DNA files are opened in the app as soon as they are written; a protein
file is left on disk, since this is a DNA viewer.

**Where they go** is set in **Settings → Sequences → Fetched sequences**. It
is a folder on this machine rather than a setting of the windows', so it is
the same wherever the app is opened from. The Import dialog shows it and can
change it too.

Only the databases the app knows are reachable: the window names a database
and what it wants, and the desktop shell builds the address. There is nowhere
for a name typed in the search box to lead but the database itself.

### Sanger traces

A `.ab1` file — what comes back from a sequencing run — opens like any other
sequence: its called bases become the sequence, and the **Trace** tab shows the
chromatogram behind them. The four dye lines are drawn in the usual colours
(A green, C blue, G grey, T red), each called base sits over its own peak, and
the grey bar under a base is how sure the machine was of it: a base below phred
20 is drawn faint, because at that point it is guessing.

The read wraps into rows down the pane, as the sequence view does, so a
seven-hundred-base read is read down the page instead of scrolled sideways for
a minute. Each row starts with the position it reaches on the sequence, and a
row holds as many whole tens as fit across the pane: the zoom slider sets how
wide a base is drawn, and the rows reflow to match. Narrowing the window
shortens the rows rather than shrinking anything.

**Features → Add Trace… (⌘⇧T)** puts a read on a sequence. Pick a trace that is
already open, or open an `.ab1` from the dialog, and OpenGene finds where it
sits: both strands are tried, so a read taken off the bottom strand is turned
over without being asked, and the ragged ends every Sanger read has are left
out rather than forced on. The dialog shows where it landed, which strand, and
how well it fits before you add anything.

Once it is on:

- the **Trace** tab draws the sequence's own bases over the read and marks
  every base they disagree about in red;
- the features from the GenBank file are drawn over each row — the stretch of
  each one that the row covers, named, and stacked where they overlap — so a
  mutation is read against whatever it lands in;
- clicking a base there selects it, which moves the map and sequence views with
  it;
- the **Sequence** tab shows each read as its own line under the strands, with
  the mismatches marked — the features, translations and sites stay where they
  were, which is the point of looking at a trace there at all.

A GenBank file cannot hold a chromatogram, so adding a trace also writes a
`misc_feature` over the stretch it covered, noting the fit and the file it came
from:

```
     misc_feature    1220..1871
                     /label="Coa4-fwd"
                     /note="Sanger trace: 652 bp, 99.1% matching, 6 mismatches"
                     /trace_file="/reads/Coa4-fwd.ab1"
```

That is what survives saving; the trace itself stays in its own `.ab1`. Untick
**Mark where it sits with a feature** to add the trace for a look without
changing the sequence, and **Remove** in the trace bar takes both off again.

`sample/Coa4-fwd.ab1` and `sample/Coa4-rev.ab1` are two reads of the sample
plasmid to try it on — written by `scripts/make_sample_trace.py`, which makes an
`.ab1` out of any GenBank file.

### Saving

**File → Save** (⌘S) writes the sequence back as GenBank, with the features and primers you added; **Save As…**
(⌘⇧S) asks where. A file that did not come from GenBank (a FASTA, say) always asks for a name.

Primers are saved as `primer_bind` features covering only the part that anneals, with the whole primer — 5′ tail
and all, the tail in lower case — in the note, as SnapGene writes it:

```text
     primer_bind     101..120
                     /label="EcoRI-fwd"
                     /note="color: black; sequence: ccggaattcTTTCCGAAGGTAACTGGCTT"
```

So a primer with bases that are not in the sequence does survive a GenBank file: the location says where it
binds, the note carries the oligo itself. Reading the file back gives the primer, tail included. Other software
that does not know this convention still sees a correct `primer_bind` binding site. A `primer_bind` feature with
no sequence in its note stays an ordinary feature.

### Restriction sites

Shown by default: enzymes that cut once (unique sites), from the 623 commercially available enzymes. The scissors
tool on the left turns them on and off; its options show enzymes that cut up to two or three times, or all 1,088
enzymes in REBASE. Enzymes with the same site and the same cut are shown under one name (the tooltip lists the
rest). Click an enzyme to select its recognition site. In the sequence view the name sits above the row with a
tick through the top strand where the enzyme cuts it — the position everyone counts from. The stagger of a
sticky end is in the tooltip, not drawn on the sequence.

Enzyme data: REBASE (http://rebase.neb.com), as packaged by Biopython. Roberts RJ, Vincze T, Posfai J, Macelis D.
REBASE in 2023: a database for enzymes, genes and genomes. *Nucleic Acids Res.* 2023;51:D629–D630. Rebuild
`app/src/data/rebase.json` with `python3 scripts/build_enzymes.py` (needs `pip install biopython`).

Melting temperatures, when NEB is the chosen calculator, come from New England Biolabs' Tm Calculator API
(https://tmapi.neb.com/), used under their terms of service. OpenGene is not affiliated with NEB.
| Shift-click | Extend the selection (sequence view) |
| Esc | Clear the selection |

On Windows and Linux use Ctrl instead of ⌘.

- Opens SnapGene `.dna` files (sequence, topology, features, primers with their full sequences, notes). The reader is ported from Biopython's SnapGeneIO, the parser OpenCloning uses.

### Editing the sequence

- A **Locked** toggle sits left of **Both strands** in the sequence view; every sequence opens locked.
- Unlocked, type bases (IUPAC letters) at the cursor, paste with ⌘V, and delete with Backspace / Delete. Typed and pasted bases go into the top strand ("Added to top strand").
- Right-click a position → **Add to bottom strand…** opens a box for bases read 5′→3′ on the bottom strand (antiparallel); the top strand gets their reverse complement.
- Features around an edit grow or shrink with it; primers and traces whose site an edit cuts into are removed, with a notice.
- ⌘Z / ⌘⇧Z undo and redo sequence edits; a run of typing is one step. Feature, primer and whole-sequence changes (reverse complement, origin) start the undo history afresh. In text fields ⌘Z is the field's own undo.
- Bases typed, pasted or added since opening are drawn in a pastel salmon. This is not saved, so it is gone when the file is reopened.
- Settings → Editing → **Add a feature for every insertion** (on by default): each insertion gets an `Insertion-N` feature (bottom-strand insertions are reverse features). Typed bases start one at the first base and extend it until the cursor moves.

- Double-click a feature (sequence view or map) to edit it in the feature dialog; adding, editing or deleting a feature can be undone with ⌘Z.
- A shown CDS translation reads on in frame past the feature to the next stop codon (dashed "in frame with" line); CDS proteins are drawn above the bar with a codon ruler, numbered every 5.

- **Align Sequencing Result** (Features menu, Cmd/Ctrl+Shift+A): pick a result file (.ab1, FASTA, FASTQ, GenBank, .dna) and each record opens in its own window, aligned to the active sequence Serial Cloner style — sequence on top, read below, `|` match, `#` mismatch, `-` on the side with a gap. Reads up to 1,000 bases use the built-in banded Smith–Waterman; longer ones (Nanopore) use minimap2, compiled in. FASTQ files are now readable too.

- **Features in segments.** The Add/Edit Feature dialog lists a feature as one or more segments (start, end, size), with a to-scale preview. Add Segment for exons around an intron, Merge Segments to make one range again. Segments may not overlap; on a circle one may cross the origin. Saved as `join(...)` / `complement(join(...))`. The map, overview and sequence view join the pieces with a thin line across each gap.

- Reads tab has its own text size (⌘+ / ⌘− and the toolbar slider act on it while Reads is showing), kept apart from the sequence view and remembered between launches.

## Linked sequencing reads

File → Add Sequencing Result… aligns a Sanger/Nanopore file to the sequence and asks for the file's name and date (its creation date by default, editable) before **linking** the reads. Linked reads are saved inside the GenBank file, so they survive Save and reopening:

- Each read is one `misc_feature` marked `/opengene_type="seqres"`, with `/opengene_name`, `/opengene_date`, `/opengene_strand`, `/opengene_read` (the read's bases, as they came) and `/opengene_cigar` (`=` match, `X` mismatch, `I` extra bases in the read, `D` bases the read lacks, `S` unaligned ends). Other programs show it as an ordinary feature; OpenGene takes it out of the feature list and shows it only in the Sequencing tab.
- The tab shows the latest read (on equal dates, the one covering most). A dropdown picks older ones, and **Manage linked reads…** lists them with coverage and an estimate of what each adds to the file, with delete.
- Adding a read whose bases are already linked does nothing but say so.
- Typing or deleting bases updates each read's CIGAR: an insertion becomes a gap in the read, a deletion becomes extra bases in the read, and the edited region stops counting as confirmed. Reverse complement and moving the origin carry reads along.
- Editing a sequence that has linked reads asks first: **Save As**, **Ignore** (until the next save) or **Do not show again** (for this open document only; reopening asks again).
- Code: `app/src/lib/reads.ts` (CIGAR logic, file format), `SequencingView.tsx`, `ManageReadsDialog.tsx`, `ReadsWarningDialog.tsx`.

### Compact reads

A linked read is stored **compact** by default: no `/opengene_read`, and `/opengene_cigar` spells out only what differs from the sequence, e.g. `5I{TTTTT}2500M1X{A>T}2M5D8M9I{GGATCCAAT}` (`M` match, `X` mismatch as sequence>read, `I` extra bases in the read, `D` sequence bases the read lacks; an `I` at either end is an unaligned end). The read is walked back out of the sequence on load; `/opengene_refcheck` is a checksum of the covered part of the sequence, and a read that no longer matches it is flagged (⚠). Older files with `/opengene_read` and `=` for matches still load and are saved the same way.

- Settings → Sequencing reads: **Compact** (default) or **Full** for reads linked from now on. A read where compact would be larger is stored in full.
- Manage linked reads shows how each read is stored and has **Compact reads info** (ⓘ) with a button to compact full reads (undoable, written on save). Reads never change form on their own.
- The Sequencing tab has a collapsible **Differences** list (mismatches, insertions, deletions); clicking a row selects it on the sequence.

## Find in sequence (⌘F)

In the Sequence tab, ⌘F opens a search bar. It aligns the query to both strands (and across the origin of a circular sequence) and reports the best hits, so near misses are found too: up to 20% of the query may differ (mismatches or small gaps; queries under 10 bases match exactly only). Hits are shaded and the bases that differ are red. ↵ / ⇧↵ step through hits, Esc closes. "restrict to perfect match" keeps only hits with 100% cover and 100% identity. Logic is in `app/src/lib/search.ts`.

## Saving and opening a project space

File → Save Project Space… (or Save… in the project space panel) writes one self-contained `.ogp`: every sequence with its features, primers and linked reads, the primer library, and every workflow with its outputs. File → Open Project Space… (or Open…) reads it back into a project space window, re-pointing workflows at the reopened sequences. The panel's Primers section lists each primer once, with the sequences it sits on.

- Cut fragments show their sticky ends in the sequence view: the bottom strand stops short under a single-stranded top, and runs on past the top strand where it carries the overhang.

- Workflow chart runs top to bottom as a tidy tree: each step sits under what feeds it, ligations centre under their parts, and joins are straight lines with one rounded turn.

- Project space sequences are marked internally as source, generated (made by a step or dialog) or final (what a workflow ends in); a workflow's Sequence step lists only sources. Each workflow card has a + on its right to branch another step off it; the + under a card puts a step in between it and what it feeds.

- The toolbar's workflow icon (⌘⇧E) switches a project space between two modes. In workflow mode the right pane lists the workflows, with **+ New workflow** and **Open workflow…** under them; click one to show it, double-click its name to rename it. Switching it off brings the sequences list back.

- A project space keeps one **Manual** workflow: every PCR, digest and ligation run from the toolbar dialogs is written into it as a step, hooked onto the sequence it ran on (or onto the step that made it, where a digest fragment is ligated on). It is a record, so it cannot be renamed, edited or re-run — only shown, saved as Markdown, or removed. It starts itself on the first hand-run action and does not take the window off what it was showing.

- In a project space window, a PCR product and a ligation product now stay in the project space (as *generated* and *final*) instead of opening in a window of their own, the way digest fragments already did. So a hand-run chain — PCR, digest, ligate — keeps every piece in one place, and the Manual workflow hooks each step onto the one that fed it. A plain sequence window has no list to keep them in, so there they still open on their own.

- Copy button on each primer card copies the sequence 5′→3′.
- Primer groups (new-group field, per-card group picker, saved in the project space file) and an Export TSV button on the primer view: group, name, 5′ overhang, complementary seq, full seq, full Tm, partial Tm; default file name `<project space>_primers.tsv`.
- Central primer repository: every primer made in the primer dialog is recorded (name, sequence, target sequence, time) in the app's storage, shared by all windows. The primer TSV gains Created and Target DNA columns, filled from it.
- Primer repository dialog (Repository button on the primer view): search every primer made in the app and export it as a TSV (`opengene_primer_repository.tsv`).
- Show All Primers in a project space shows the primers of every sequence in it (not the last viewed one); the group dropdown on a primer card has "+ New group…".
- Project spaces (called workspaces before) save as `.ogp` files (JSON inside) carrying a `file_protocol_version`. Older `.ogspace` and `.json` files still open, and the first Save makes an `.ogp` copy, leaving the old file as it was; a file from a newer OpenGene is refused with a message. Double-click or drop an `.ogp` to open it.
- Sequence windows and project space windows never share a tab bar: a project space opened from (or dropped on) a sequence window gets its own window.
- Installers for macOS, Windows and Linux are on the [Releases page](https://github.com/abhinavb22/OpenGene/releases). To publish a new version, raise `version` in `app/src-tauri/tauri.conf.json`, commit, then push a matching tag (`git tag v1.0.1 && git push origin v1.0.1`); GitHub Actions builds and publishes it. Running the Release workflow by hand builds the installers without publishing.
- The app checks GitHub for a newer release as it starts and offers to install it (Settings → General turns this off, and has Check Now). Updates are signed: the private key is the `TAURI_SIGNING_PRIVATE_KEY` repository secret, and losing it means installed copies can no longer be updated. The Mac App Store build has no updater.

- The Features window lists Edit, Duplicate and Delete against every feature (double-clicking a row edits it too), and has an **Add Feature…** button, so the actions the sequence view hides behind a double-click are in plain sight. Duplicate makes a copy on the same bases, named `<name> copy`.
- Zooming the sequence view now grows everything in a row, not just the bases: feature bars and their names, protein tracks and codon numbers, ORF strips, enzyme names and primers all scale with the text size.
- The Map tab has its own zoom (a slider in the header, in place of the text size, with + and − buttons, up to 1000%; also ⌘+ / ⌘−, or a trackpad pinch over the map). A linear map is drawn wider and the pane scrolls over it; a circular map grows around its top (see "Zooming and turning the circular map"). Clicking the percentage fits it back to the pane.
- A primer that carries a point change is now shown annealed over the mismatch, with the mismatching bases in red on the sequence view and in the primer dialog ("1 base of this primer does not match…"). A real 5′ overhang is still treated as an overhang: the extension only counts when nearly all of the remaining primer matches. The Primers window shows ⚠ with the number of bases that differ.
- Hovering the sequence shows the position of the base under the pointer.
- Double-clicking an ORF selects the whole reading frame (a single click still picks one amino acid).

## Primer binding by alignment

A primer is placed by aligning it to the template rather than by looking for
an exact copy of its last 10 bases. The alignment is anchored at
the 3′ end: the last 3 bases must pair, because a polymerase will not extend
from a mismatched 3′ end, and mismatches are allowed anywhere else. Each
candidate site scores its matching bases less twice its mismatches, and a site
has to be worth at least 10 clean bases to count. The best-scoring stretch is
the anneal; whatever is left at the 5′ end is the tail. The same rule now
decides what PCR amplifies, so what is drawn is what PCR uses.

## Primers drawn as they pair

Nothing that fails to pair is drawn on the DNA. The 5′ tail, a mismatched base
and an insertion all step up one level, clear of the sequence, and are drawn in
grey — a mismatch no longer shows in red. Template the primer skips is left
empty and spanned by a dashed grey line joining the parts that do anneal.

The alignment behind it allows gaps: up to 60 bases of template may be skipped
(a deletion the primer carries), and primer bases with nothing to pair with sit
over the join (an insertion). No gap may open within 8 bases of the 3′ end, so
the bases that prime always pair in one piece.

## Zooming and turning the circular map

The zoom slider on a circular map grows the circle around its top, which starts
at base 1, instead of enlarging the whole canvas. Scrolling over the map turns
it, at any zoom, so zooming always closes in on whatever has been scrolled to
the top. This replaces the rotate button. Clicking the percentage goes back to the
whole map with base 1 at the top. Zoomed in, names sit beside their features;
one with no room is left out until the map is zoomed further, but its mark stays.

Double-clicking an amino acid in a translation (an ORF strip or a CDS) selects the
whole translated region; a single click still picks the one codon.

Zooming the map also thickens the feature bars (with the names in them) and the DNA line, much more gently
than the zoom itself: evenly from their normal size at 100% to double at 1000%.

Open reading frames run from a start codon (ATG) to a stop and are at least the set length (75 amino acids by
default). "Show all" covers all six frames; ticking +1, +2, +3, −1, −2 or −3 shows only the ticked frames.

Translations of annotated CDS features are in the same ORF button's options, as "Show annotated CDS only". It
replaces the ORFs while it is on.

Hovering over the sequence highlights the base pair under the pointer, with its
position beside it. The highlight sits in its own layer, so moving the mouse does
not redraw the sequence.

`scripts/test-build.sh` builds and opens "OpenGene Test", a separate app with its
own icon and settings, beside the installed OpenGene. `scripts/release.sh` raises
the version and pushes it; GitHub Actions builds the installers, and installed
copies offer the update when they next start.

## Enzyme cuts on hover

Hovering over a restriction enzyme, on either map or in the sequence, draws its
recognition site on both strands with a triangle at each cut, and the position
it cuts after. In the sequence, a blue line also traces the cut through both
strands.

When a newer version is found, a blue button appears at the bottom left of every
window. Clicking it installs the update and restarts the app; there is no pop-up.

## Feedback

Help → Send Feedback… opens a message to the developer in your email app, with
OpenGene's version and your system filled in. Settings → General shows the
address too, with a Copy button.
