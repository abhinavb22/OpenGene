//! Placing long reads, such as a whole-plasmid Nanopore consensus, with
//! minimap2.
//!
//! The banded Smith–Waterman in `align.rs` suits a Sanger read of a few
//! hundred bases, but cannot cross the long gaps a read of several thousand
//! may carry. minimap2 is what long-read work uses for this; it is compiled
//! into the app, so there is nothing to install.
//!
//! [`place_read`] picks between the two on the read's length alone.

use minimap2::Aligner;

use crate::align::{align_read, clean, revcomp, Alignment, Op, OpKind};
use crate::model::Strand;

/// Reads longer than this are taken to be Nanopore reads and go to minimap2.
pub const LONG_READ: usize = 1000;

/// Places `read` on `reference` with whichever aligner suits its length.
pub fn place_read(reference: &str, circular: bool, read: &str) -> Option<Alignment> {
    if clean(read).len() > LONG_READ {
        align_long_read(reference, circular, read)
    } else {
        align_read(reference, circular, read)
    }
}

/// Places a long read with minimap2's Nanopore preset. `None` when it maps
/// nowhere.
pub fn align_long_read(reference: &str, circular: bool, read: &str) -> Option<Alignment> {
    let reference = clean(reference);
    let read = clean(read);
    if reference.is_empty() || read.is_empty() {
        return None;
    }
    let length = reference.len();
    // A circular sequence is laid out twice, so a read that crosses the
    // origin, or one that starts somewhere else round the plasmid, is still
    // one unbroken stretch.
    let mut work = reference.clone();
    if circular {
        work.extend_from_within(..);
    }

    let aligner = Aligner::builder().map_ont().with_cigar().with_seq(&work).ok()?;
    let mappings = aligner.map(&read, false, false, None, None, None).ok()?;
    let best = mappings
        .iter()
        .filter(|m| !m.is_supplementary)
        .filter_map(|m| Some((m, m.alignment.as_ref()?.cigar.as_ref()?)))
        .max_by_key(|(m, _)| (m.is_primary, m.match_len))?;
    let (mapping, cigar) = best;

    let strand = match mapping.strand {
        minimap2::Strand::Forward => Strand::Forward,
        minimap2::Strand::Reverse => Strand::Reverse,
    };
    let oriented = match strand {
        Strand::Forward => read.clone(),
        Strand::Reverse => revcomp(&read),
    };
    // minimap2 gives the read's span on its own strand; ours is in the
    // direction it aligned.
    let (qs, qe) = (mapping.query_start as usize, mapping.query_end as usize);
    let read_start = match strand {
        Strand::Forward => qs,
        Strand::Reverse => read.len() - qe,
    };
    let start = mapping.target_start as usize;

    let mut ops: Vec<Op> = Vec::new();
    let (mut matches, mut mismatches, mut gaps) = (0, 0, 0);
    let (mut r, mut q) = (start, read_start);
    for &(len, code) in cigar {
        let len = len as usize;
        let kind = match code {
            0 | 7 | 8 => {
                for k in 0..len {
                    if work[r + k] == oriented[q + k] {
                        matches += 1;
                    } else {
                        mismatches += 1;
                    }
                }
                r += len;
                q += len;
                OpKind::Match
            }
            1 => {
                q += len;
                gaps += len;
                OpKind::Insert
            }
            2 | 3 => {
                r += len;
                gaps += len;
                OpKind::Delete
            }
            _ => continue, // clipping: outside the aligned stretch
        };
        match ops.last_mut() {
            Some(last) if last.kind == kind => last.len += len,
            _ => ops.push(Op { kind, len }),
        }
    }

    let score = mapping
        .alignment
        .as_ref()
        .and_then(|a| a.alignment_score)
        .unwrap_or(matches as i32 * 2);
    let mut found = Alignment {
        start,
        end: r,
        strand,
        read_start,
        read_end: q,
        matches,
        mismatches,
        gaps,
        score,
        ops,
    };
    if found.start >= length {
        found.start -= length;
        found.end -= length;
    }
    Some(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bases(length: usize, mut seed: u64) -> Vec<u8> {
        (0..length)
            .map(|_| {
                seed = (seed * 48271) % 2147483647;
                b"ACGT"[seed as usize % 4]
            })
            .collect()
    }

    fn text(b: &[u8]) -> String {
        String::from_utf8(b.to_vec()).unwrap()
    }

    #[test]
    fn short_reads_stay_with_the_banded_aligner_and_long_ones_go_to_minimap2() {
        let reference = bases(6000, 7);
        let short = place_read(&text(&reference), false, &text(&reference[1000..1600])).unwrap();
        assert_eq!((short.start, short.end), (1000, 1600));
        let long = place_read(&text(&reference), false, &text(&reference[500..4500])).unwrap();
        assert_eq!((long.start, long.end), (500, 4500));
        assert_eq!(long.mismatches, 0);
        assert_eq!(long.ops, vec![Op { kind: OpKind::Match, len: 4000 }]);
    }

    #[test]
    fn crosses_a_long_deletion_the_band_could_not() {
        let reference = bases(6000, 11);
        // The read is missing 300 bases of the reference.
        let mut read = reference[1000..3000].to_vec();
        read.extend_from_slice(&reference[3300..5000]);
        let found = align_long_read(&text(&reference), false, &text(&read)).unwrap();
        assert_eq!((found.start, found.end), (1000, 5000));
        assert!(found.ops.contains(&Op { kind: OpKind::Delete, len: 300 }), "{:?}", found.ops);
    }

    #[test]
    fn a_whole_plasmid_read_from_another_origin_on_the_bottom_strand() {
        let reference = bases(5000, 13);
        let mut rotated = reference[3000..].to_vec();
        rotated.extend_from_slice(&reference[..3000]);
        let read = revcomp(&rotated);
        let found = align_long_read(&text(&reference), true, &text(&read)).unwrap();
        assert_eq!(found.strand, Strand::Reverse);
        assert_eq!(found.start, 3000);
        assert_eq!(found.end, 8000);
        assert_eq!(found.matches, 5000);
    }
}
