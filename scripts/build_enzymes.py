#!/usr/bin/env python3
"""Build app/src/data/rebase.json, OpenGene's restriction enzyme table.

The data comes from REBASE, the public restriction enzyme database
(http://rebase.neb.com; Roberts RJ, Vincze T, Posfai J, Macelis D.
REBASE in 2023: a database for enzymes, genes and genomes. Nucleic Acids
Res. 2023;51:D629-D630), as packaged by Biopython's Bio.Restriction.

    pip install biopython
    python3 scripts/build_enzymes.py

Each enzyme is [name, site, fst5, fst3, scd5, scd3, suppliers]:
  site       recognition sequence, 5'->3', IUPAC letters
  fst5       first cut on the top strand, relative to the start of the site
             (EcoRI G^AATTC: 1); null when the cut position is not known
  fst3       first cut on the bottom strand, relative to the end of the
             site (EcoRI: -1)
  scd5/scd3  second cut, for enzymes that cut on both sides of the site
  suppliers  one letter per commercial supplier (see "suppliers"); empty if
             not sold
"""
import json
from pathlib import Path

import Bio
from Bio.Restriction import Restriction_Dictionary as R

out = Path(__file__).resolve().parent.parent / "app" / "src" / "data" / "rebase.json"

enzymes = []
for name, e in sorted(R.rest_dict.items(), key=lambda kv: kv[0].lower()):
    enzymes.append([name, e["site"], e["fst5"], e["fst3"], e["scd5"], e["scd3"], "".join(sorted(e["suppl"]))])

data = {
    "source": f"REBASE (rebase.neb.com), via Biopython {Bio.__version__} Bio.Restriction",
    "citation": "Roberts RJ, Vincze T, Posfai J, Macelis D. REBASE in 2023: a database for enzymes, genes and genomes. Nucleic Acids Res. 2023;51:D629-D630.",
    "suppliers": {code: name for code, (name, _) in sorted(R.suppliers.items())},
    "enzymes": enzymes,
}
out.write_text(json.dumps(data, separators=(",", ":")) + "\n")
print(f"wrote {len(enzymes)} enzymes to {out}")
