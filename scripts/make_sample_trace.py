#!/usr/bin/env python3
"""Makes a Sanger trace file (.ab1) out of part of a GenBank sequence.

Real .ab1 files come off a sequencer; this writes one with the same layout so
the trace viewer has something to open. The read is taken from the sample
plasmid, given the ragged ends and the occasional miscall a real read has, and
the four dye channels are drawn as gaussian peaks under the bases called.

    python3 scripts/make_sample_trace.py sample/YH3VWY_1_sample_1.gbk \
        --start 1200 --length 700 --out sample/Coa4-fwd.ab1
"""

import argparse
import math
import random
import struct
from pathlib import Path

BASES = "ACGT"
# The order the channels are written in, which FWO_ records.
CHANNEL_ORDER = "GATC"
SPACING = 12  # sample points between one base and the next


def read_genbank(path: Path) -> str:
    sequence, in_origin = [], False
    for line in path.read_text().splitlines():
        if line.startswith("ORIGIN"):
            in_origin = True
        elif line.startswith("//"):
            break
        elif in_origin:
            sequence.append("".join(c for c in line if c.isalpha()))
    return "".join(sequence).upper()


def complement(base: str) -> str:
    return {"A": "T", "T": "A", "G": "C", "C": "G"}.get(base, base)


def entry(tag: str, number: int, kind: int, elem_size: int, count: int, data: bytes, offset: int) -> bytes:
    """One 28-byte directory entry. Data of four bytes or fewer goes inline."""
    if len(data) <= 4:
        packed = data.ljust(4, b"\0")
        offset_field = struct.unpack(">I", packed)[0]
    else:
        offset_field = offset
    return struct.pack(">4sihhIII", tag.encode(), number, kind, elem_size, count, len(data), offset_field) + b"\0\0\0\0"


def build(read: str, quality: list[int], channels: dict[str, list[int]], peaks: list[int], name: str) -> bytes:
    shorts = lambda values: b"".join(struct.pack(">h", min(32767, max(-32768, v))) for v in values)
    items = [
        ("FWO_", 1, 2, 1, 4, CHANNEL_ORDER.encode()),
        ("PBAS", 1, 2, 1, len(read), read.encode()),
        ("PBAS", 2, 2, 1, len(read), read.encode()),
        ("PCON", 1, 1, 1, len(quality), bytes(quality)),
        ("PCON", 2, 1, 1, len(quality), bytes(quality)),
        ("PLOC", 1, 4, 2, len(peaks), shorts(peaks)),
        ("PLOC", 2, 4, 2, len(peaks), shorts(peaks)),
        ("SMPL", 1, 18, 1, len(name) + 1, bytes([len(name)]) + name.encode()),
        ("MODL", 1, 19, 1, 7, b"3730xl\0"),
        ("RUND", 1, 10, 4, 1, struct.pack(">hBB", 2026, 12, 14)),
        ("RUNT", 1, 11, 4, 1, bytes([9, 30, 15, 0])),
    ]
    for i, base in enumerate(CHANNEL_ORDER):
        items.append(("DATA", 9 + i, 4, 2, len(channels[base]), shorts(channels[base])))

    head = b"ABIF" + struct.pack(">h", 101)
    dir_at = len(head) + 28
    root = entry("tdir", 1, 1023, 28, len(items), b"x" * (len(items) * 28), dir_at)
    blob_at = dir_at + len(items) * 28
    directory, blob = b"", b""
    for tag, number, kind, elem_size, count, data in items:
        directory += entry(tag, number, kind, elem_size, count, data, blob_at + len(blob))
        if len(data) > 4:
            blob += data
    return head + root + directory + blob


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("genbank", type=Path)
    parser.add_argument("--start", type=int, default=1200, help="1-based position the read starts at")
    parser.add_argument("--length", type=int, default=700)
    parser.add_argument("--reverse", action="store_true", help="read the bottom strand")
    parser.add_argument("--name", default="Coa4-fwd")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--seed", type=int, default=7)
    args = parser.parse_args()

    random.seed(args.seed)
    sequence = read_genbank(args.genbank)
    piece = sequence[args.start - 1 : args.start - 1 + args.length]
    if args.reverse:
        piece = "".join(complement(b) for b in reversed(piece))

    # A real read is rubbish for the first few dozen bases, good in the middle
    # and fades out at the end; miscalls follow the same shape.
    read, quality = [], []
    for i, base in enumerate(piece):
        from_start, from_end = i, len(piece) - 1 - i
        confidence = min(1.0, from_start / 40) * min(1.0, from_end / 60)
        score = int(8 + 50 * confidence)
        if random.random() > confidence * 0.995:
            base = random.choice([b for b in BASES if b != base]) if random.random() < 0.7 else "N"
            score = min(score, 12)
        read.append(base)
        quality.append(min(62, score))
    read = "".join(read)

    peaks = [SPACING + i * SPACING for i in range(len(read))]
    total = peaks[-1] + SPACING
    channels = {b: [random.randint(2, 18) for _ in range(total)] for b in BASES}
    for i, base in enumerate(read):
        height = 300 + 700 * (quality[i] / 60) + random.randint(-60, 60)
        for offset in range(-SPACING // 2, SPACING // 2 + 1):
            at = peaks[i] + offset
            if 0 <= at < total:
                shape = math.exp(-(offset**2) / (2 * 2.4**2))
                for b in BASES:
                    # The called base gets the peak; a little of it bleeds into the others.
                    share = 1.0 if b == base else 0.04
                    if base == "N" and b in BASES:
                        share = 0.4  # nothing clearly won
                    channels[b][at] = int(channels[b][at] + height * shape * share)

    args.out.write_bytes(build(read, quality, channels, peaks, args.name))
    poor = sum(1 for q in quality if q < 20)
    print(f"{args.out}: {len(read)} bases, {poor} of them poor, {total} sample points")


if __name__ == "__main__":
    main()
