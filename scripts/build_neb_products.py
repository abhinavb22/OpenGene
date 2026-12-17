#!/usr/bin/env python3
"""Fetch NEB's list of PCR products for the Tm calculator.

The Tm API wants a `prodcode` naming the polymerase and buffer, because each
one has its own salt conditions and annealing rule. The list changes rarely,
so it is bundled rather than fetched at run time:

    python3 scripts/build_neb_products.py

Writes app/src/data/nebProducts.json. See https://tmapi.neb.com/.
"""

import json
import pathlib
import urllib.request

URL = "https://tmapi.neb.com/docs/productcodes"
OUT = pathlib.Path(__file__).resolve().parent.parent / "app" / "src" / "data" / "nebProducts.json"


def main() -> None:
    # The server refuses urllib's default user agent.
    request = urllib.request.Request(URL, headers={"User-Agent": "OpenGene-build-script"})
    with urllib.request.urlopen(request, timeout=30) as response:
        body = json.load(response)
    if not body.get("success"):
        raise SystemExit(f"{URL} returned {body!r}")
    products = [
        {"code": p["prodcode"], "name": p["name"], "catalog": p["catalog"]}
        for p in body["data"]
    ]
    out = {
        "source": URL,
        "fetched": body["meta"]["datetime"][:10],
        "products": products,
    }
    OUT.write_text(json.dumps(out, indent=1) + "\n")
    print(f"{len(products)} products -> {OUT}")


if __name__ == "__main__":
    main()
