//! Finding where a read sits on a sequence.
//!
//! A Sanger read is a few hundred bases that came off a machine, with
//! miscalls in it and rubbish at both ends; the sequence it was read from may
//! be thousands of bases long and circular. Lining the two up by comparing
//! every base against every other would be slow and mostly wasted, so this
//! works the way read mappers do:
//!
//! 1. **Seed.** Both are chopped into 11-base words. A word the read and the
//!    sequence share says the read may sit at that offset — its *diagonal*.
//!    The diagonal with the most votes is where the read almost certainly is.
//! 2. **Extend.** A Smith–Waterman alignment is then run in a narrow band
//!    around that diagonal, which gives the exact placement, the mismatches
//!    and any insertions or deletions. Being a local alignment, it stops of
//!    its own accord where the read turns to noise, so the poor ends are
//!    trimmed rather than forced on.
//!
//! Both orientations are tried, and the better-scoring one wins: a read is
//! just as often taken off the bottom strand.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::model::Strand;

/// Word length for seeding. Long enough to be rare in a plasmid, short enough
/// that a run of miscalls still leaves whole words intact.
const SEED: usize = 11;
/// How far to either side of the seeded diagonal the alignment may stray,
/// which is also the longest insertion or deletion it can cross.
const BAND: i64 = 48;
const MATCH: i32 = 2;
const MISMATCH: i32 = -4;
const GAP: i32 = -6;
/// Below this an alignment is not worth reporting: about 20 bases of match.
const MIN_SCORE: i32 = 40;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OpKind {
    /// Bases line up, matching or not.
    Match,
    /// The read has bases the sequence does not.
    Insert,
    /// The sequence has bases the read does not.
    Delete,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Op {
    pub kind: OpKind,
    pub len: usize,
}

/// Where a read sits on a sequence, and how well it fits.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Alignment {
    /// Where the aligned stretch starts on the top strand, 0-based.
    pub start: usize,
    /// Where it ends. On a circular sequence this may run past the length,
    /// meaning the read crosses the origin, as primers are written here too.
    pub end: usize,
    /// `Reverse` when the read matches the bottom strand. The read is then
    /// used reverse complemented, so base `i` of the aligned read is base
    /// `read.len() - 1 - i` of the file.
    pub strand: Strand,
    /// The part of the read that aligned, as offsets into the read *in the
    /// direction it aligned*. What falls outside is the noise at the ends.
    pub read_start: usize,
    pub read_end: usize,
    pub matches: usize,
    pub mismatches: usize,
    /// Bases skipped on one side or the other.
    pub gaps: usize,
    pub score: i32,
    /// The alignment itself, walked from (`start`, `read_start`).
    pub ops: Vec<Op>,
}

impl Alignment {
    /// How much of the aligned stretch matched, 0…1.
    pub fn identity(&self) -> f64 {
        let total = self.matches + self.mismatches + self.gaps;
        if total == 0 {
            0.0
        } else {
            self.matches as f64 / total as f64
        }
    }
}

pub(crate) fn clean(text: &str) -> Vec<u8> {
    text.bytes()
        .filter(|b| b.is_ascii_alphabetic())
        .map(|b| b.to_ascii_uppercase())
        .collect()
}

fn complement(base: u8) -> u8 {
    match base {
        b'A' => b'T',
        b'T' => b'A',
        b'G' => b'C',
        b'C' => b'G',
        b'R' => b'Y',
        b'Y' => b'R',
        b'K' => b'M',
        b'M' => b'K',
        b'B' => b'V',
        b'V' => b'B',
        b'D' => b'H',
        b'H' => b'D',
        other => other,
    }
}

pub(crate) fn revcomp(bases: &[u8]) -> Vec<u8> {
    bases.iter().rev().map(|b| complement(*b)).collect()
}

/// `N` matches nothing in particular, so it is never counted as agreement.
fn same(a: u8, b: u8) -> bool {
    a == b && a != b'N'
}

/// Picks the offset the read most likely sits at, by counting shared words.
/// Diagonals are counted in buckets so that a read with a few indels in it
/// still votes together.
fn best_diagonal(reference: &[u8], read: &[u8]) -> Option<i64> {
    if read.len() < SEED || reference.len() < SEED {
        return None;
    }
    let mut index: HashMap<&[u8], Vec<usize>> = HashMap::new();
    for (at, word) in reference.windows(SEED).enumerate() {
        let places = index.entry(word).or_default();
        // A word that turns up everywhere (a repeat) says nothing; stop counting it.
        if places.len() < 64 {
            places.push(at);
        }
    }
    let mut votes: HashMap<i64, u32> = HashMap::new();
    for (at, word) in read.windows(SEED).enumerate() {
        let Some(places) = index.get(word) else { continue };
        if places.len() >= 64 {
            continue;
        }
        for place in places {
            *votes.entry(*place as i64 - at as i64).or_default() += 1;
        }
    }
    // Neighbouring diagonals belong to the same placement, so they are summed
    // in buckets a band wide before the best one is picked.
    let mut buckets: HashMap<i64, (u32, i64)> = HashMap::new();
    for (diagonal, count) in &votes {
        let entry = buckets.entry(diagonal.div_euclid(BAND)).or_default();
        entry.0 += count;
        // Keep the diagonal that carried the most votes in this bucket.
        if votes.get(&entry.1).copied().unwrap_or(0) < *count {
            entry.1 = *diagonal;
        }
    }
    let mut best: Option<(u32, i64)> = None;
    for (bucket, (count, diagonal)) in &buckets {
        // Count the neighbour too: a placement can straddle two buckets.
        let total = count + buckets.get(&(bucket + 1)).map_or(0, |n| n.0) + buckets.get(&(bucket - 1)).map_or(0, |n| n.0);
        if best.is_none_or(|(b, _)| total > b) {
            best = Some((total, *diagonal));
        }
    }
    best.map(|(_, diagonal)| diagonal)
}

/// Adds one more step to the alignment, lengthening the last run where it can.
fn push(ops: &mut Vec<Op>, kind: OpKind) {
    match ops.last_mut() {
        Some(last) if last.kind == kind => last.len += 1,
        _ => ops.push(Op { kind, len: 1 }),
    }
}

/// Smith–Waterman in a band around `diagonal`, which is where the seeds say
/// the read sits. Returns the best local alignment found there.
fn banded(reference: &[u8], read: &[u8], diagonal: i64) -> Option<Alignment> {
    let n = reference.len() as i64;
    let m = read.len();
    let width = (2 * BAND + 1) as usize;
    // Which way each cell was reached, so the alignment can be walked back.
    const STOP: u8 = 0;
    const DIAG: u8 = 1;
    const UP: u8 = 2; // a base of the read with nothing under it
    const LEFT: u8 = 3; // a base of the sequence with nothing over it
    let mut from = vec![STOP; (m + 1) * width];
    let mut prev = vec![0i32; width + 1];
    let mut cur = vec![0i32; width + 1];
    let mut best = (0i32, 0usize, 0usize); // score, read index, offset in the band

    for i in 1..=m {
        // In row i the band covers these columns of the sequence.
        let first = i as i64 + diagonal - BAND;
        cur.iter_mut().for_each(|c| *c = 0);
        for offset in 0..width {
            let j = first + offset as i64;
            if j < 1 || j > n {
                continue;
            }
            let hit = same(read[i - 1], reference[j as usize - 1]);
            // The diagonal neighbour keeps its offset one row up; the one
            // above is one further along, the one to the left one back.
            let mut score = prev[offset] + if hit { MATCH } else { MISMATCH };
            let mut dir = DIAG;
            let up = prev[offset + 1] + GAP;
            if up > score {
                score = up;
                dir = UP;
            }
            let left = if offset > 0 { cur[offset - 1] + GAP } else { i32::MIN / 2 };
            if left > score {
                score = left;
                dir = LEFT;
            }
            if score <= 0 {
                score = 0;
                dir = STOP;
            }
            cur[offset] = score;
            from[i * width + offset] = dir;
            if score > best.0 {
                best = (score, i, offset);
            }
        }
        std::mem::swap(&mut prev, &mut cur);
    }

    if best.0 < MIN_SCORE {
        return None;
    }
    // Walk back from the best cell to where the alignment started.
    let (score, mut i, mut offset) = best;
    let end_ref = (i as i64 + diagonal - BAND + offset as i64) as usize; // 1-based, inclusive
    let read_end = i;
    let (mut matches, mut mismatches, mut gaps) = (0usize, 0usize, 0usize);
    let mut ops: Vec<Op> = Vec::new();
    loop {
        let dir = from[i * width + offset];
        let j = (i as i64 + diagonal - BAND + offset as i64) as usize;
        match dir {
            DIAG => {
                if same(read[i - 1], reference[j - 1]) {
                    matches += 1;
                } else {
                    mismatches += 1;
                }
                push(&mut ops, OpKind::Match);
                i -= 1;
            }
            UP => {
                gaps += 1;
                push(&mut ops, OpKind::Insert);
                i -= 1;
                offset += 1;
            }
            LEFT => {
                gaps += 1;
                push(&mut ops, OpKind::Delete);
                offset -= 1;
            }
            _ => break,
        }
    }
    ops.reverse();
    // The walk stops on the cell *before* the alignment, whose 1-based column
    // is therefore the 0-based position the alignment starts at.
    let start_ref = (i as i64 + diagonal - BAND + offset as i64) as usize;
    Some(Alignment {
        start: start_ref,
        end: end_ref,
        strand: Strand::Forward,
        read_start: i,
        read_end,
        matches,
        mismatches,
        gaps,
        score,
        ops,
    })
}

/// Places `read` on `reference`, trying both strands. `None` when the read
/// does not belong to this sequence at all.
pub fn align_read(reference: &str, circular: bool, read: &str) -> Option<Alignment> {
    let reference = clean(reference);
    let read = clean(read);
    if reference.is_empty() || read.len() < SEED {
        return None;
    }
    // A circular sequence is laid out once and a bit, so a read that crosses
    // the origin is still one unbroken stretch to align against.
    let length = reference.len();
    let mut work = reference.clone();
    if circular {
        let overlap = read.len().min(length);
        work.extend_from_within(..overlap);
    }

    let mut best: Option<Alignment> = None;
    for strand in [Strand::Forward, Strand::Reverse] {
        let oriented = match strand {
            Strand::Forward => read.clone(),
            Strand::Reverse => revcomp(&read),
        };
        let Some(diagonal) = best_diagonal(&work, &oriented) else { continue };
        let Some(mut found) = banded(&work, &oriented, diagonal) else { continue };
        found.strand = strand;
        if best.as_ref().is_none_or(|b| found.score > b.score) {
            best = Some(found);
        }
    }

    let mut found = best?;
    // An alignment that landed in the repeated tail is the same one found a
    // lap earlier, so it is reported at its place on the sequence itself.
    if found.start >= length {
        found.start -= length;
        found.end -= length;
    }
    Some(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Bases with no repeats in them, so a read belongs in one place only.
    fn bases(length: usize) -> String {
        let mut seed: u64 = 7;
        (0..length)
            .map(|_| {
                seed = (seed * 48271) % 2147483647;
                "ACGT".as_bytes()[seed as usize % 4] as char
            })
            .collect()
    }

    fn rc(text: &str) -> String {
        String::from_utf8(revcomp(text.as_bytes())).unwrap()
    }

    #[test]
    fn finds_a_read_taken_straight_off_the_sequence() {
        let reference = bases(3000);
        let found = align_read(&reference, false, &reference[800..1400]).unwrap();
        assert_eq!((found.start, found.end), (800, 1400));
        assert_eq!(found.strand, Strand::Forward);
        assert_eq!(found.matches, 600);
        assert_eq!(found.mismatches, 0);
        assert_eq!(found.ops, vec![Op { kind: OpKind::Match, len: 600 }]);
        assert_eq!(found.identity(), 1.0);
    }

    #[test]
    fn finds_a_read_that_came_off_the_other_strand() {
        let reference = bases(3000);
        let found = align_read(&reference, false, &rc(&reference[800..1400])).unwrap();
        assert_eq!((found.start, found.end), (800, 1400));
        assert_eq!(found.strand, Strand::Reverse);
        assert_eq!(found.mismatches, 0);
        // Read in the direction it aligned, so the whole of it is used.
        assert_eq!((found.read_start, found.read_end), (0, 600));
    }

    #[test]
    fn counts_miscalled_bases_without_giving_up() {
        let reference = bases(3000);
        let mut read: Vec<u8> = reference[800..1400].bytes().collect();
        read[100] = if read[100] == b'A' { b'C' } else { b'A' };
        read[300] = if read[300] == b'G' { b'T' } else { b'G' };
        let found = align_read(&reference, false, std::str::from_utf8(&read).unwrap()).unwrap();
        assert_eq!((found.start, found.end), (800, 1400));
        assert_eq!(found.mismatches, 2);
        assert_eq!(found.matches, 598);
        // Mismatches do not break the run: they are still base against base.
        assert_eq!(found.ops, vec![Op { kind: OpKind::Match, len: 600 }]);
        assert!((found.identity() - 598.0 / 600.0).abs() < 1e-9);
    }

    #[test]
    fn crosses_a_base_the_read_is_missing() {
        let reference = bases(3000);
        let mut read = reference[800..1400].to_string();
        read.remove(300); // the sequence has a base the read does not
        let found = align_read(&reference, false, &read).unwrap();
        assert_eq!((found.start, found.end), (800, 1400));
        assert_eq!(found.gaps, 1);
        assert_eq!(found.ops.iter().filter(|o| o.kind == OpKind::Delete).count(), 1);
        assert_eq!(found.ops.iter().map(|o| o.len).sum::<usize>(), 600);
    }

    #[test]
    fn crosses_a_base_the_read_has_too_many_of() {
        let reference = bases(3000);
        let mut read = reference[800..1400].to_string();
        read.insert(300, 'A');
        let found = align_read(&reference, false, &read).unwrap();
        assert_eq!((found.start, found.end), (800, 1400));
        assert_eq!(found.ops.iter().filter(|o| o.kind == OpKind::Insert).count(), 1);
        assert_eq!((found.read_start, found.read_end), (0, 601));
    }

    #[test]
    fn leaves_the_noise_at_the_ends_of_a_read_out() {
        let reference = bases(3000);
        // What a Sanger read looks like: rubbish, the real thing, more rubbish.
        let read = format!("{}{}{}", "GGCTGGCTAGCTGGCA", &reference[800..1300], "ACACACACACACACAC");
        let found = align_read(&reference, false, &read).unwrap();
        assert_eq!(found.start, 800);
        // The edges can creep a base or two where a noisy base happens to
        // match, but the sixteen bases of rubbish at each end are left out.
        assert!((1300..=1304).contains(&found.end), "the noisy end was kept: {}", found.end);
        assert!(found.read_start >= 14, "the noisy start was kept: {}", found.read_start);
        assert!(found.read_end <= 520, "the noisy end was kept: {}", found.read_end);
        assert_eq!(found.mismatches, 0);
    }

    #[test]
    fn follows_a_read_round_the_origin_of_a_plasmid() {
        let reference = bases(3000);
        let read = format!("{}{}", &reference[2900..], &reference[..200]);
        let found = align_read(&reference, true, &read).unwrap();
        assert_eq!(found.start, 2900);
        assert_eq!(found.end, 3200); // past the end: it carries on past the origin
        assert_eq!(found.mismatches, 0);
    }

    #[test]
    fn a_linear_sequence_does_not_wrap() {
        let reference = bases(3000);
        let read = format!("{}{}", &reference[2900..], &reference[..200]);
        // Nothing joins the two ends of a linear sequence, so the read cannot
        // sit across them: the longer half of it wins and the rest is left off.
        let found = align_read(&reference, false, &read).unwrap();
        assert_eq!((found.start, found.end), (0, 200));
        assert_eq!((found.read_start, found.read_end), (100, 300));
    }

    #[test]
    fn says_nothing_when_the_read_is_from_somewhere_else() {
        let reference = bases(3000);
        let mut seed: u64 = 99;
        let other: String = (0..500)
            .map(|_| {
                seed = (seed * 48271) % 2147483647;
                "ACGT".as_bytes()[seed as usize % 4] as char
            })
            .collect();
        assert!(align_read(&reference, false, &other).is_none());
        assert!(align_read(&reference, false, "ACGT").is_none()); // too short to seed
        assert!(align_read("", false, &reference).is_none());
    }

    #[test]
    fn lands_on_one_copy_when_the_sequence_repeats_itself() {
        // bases() starts from the same seed every time, so this sequence is
        // the same stretch three times over and the read fits all three.
        let reference = format!("{}{}{}", bases(1000), bases(1000), bases(800));
        let found = align_read(&reference, false, &reference[2100..2600]).unwrap();
        // Which copy it picks is arbitrary, but it must pick one and fit it
        // exactly rather than smear itself across them.
        assert_eq!(found.mismatches, 0);
        assert_eq!(found.matches, 500);
        assert!([100, 1100, 2100].contains(&found.start), "landed at {}", found.start);
        assert_eq!(found.end, found.start + 500);
    }
}
