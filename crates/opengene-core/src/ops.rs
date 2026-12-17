//! Basic sequence operations.

/// Complement of one IUPAC nucleotide code, keeping case.
pub fn complement_base(base: u8) -> u8 {
    match base {
        b'A' => b'T', b'T' => b'A', b'U' => b'A', b'G' => b'C', b'C' => b'G',
        b'R' => b'Y', b'Y' => b'R', b'K' => b'M', b'M' => b'K',
        b'B' => b'V', b'V' => b'B', b'D' => b'H', b'H' => b'D',
        b'S' => b'S', b'W' => b'W', b'N' => b'N',
        b'a' => b't', b't' => b'a', b'u' => b'a', b'g' => b'c', b'c' => b'g',
        b'r' => b'y', b'y' => b'r', b'k' => b'm', b'm' => b'k',
        b'b' => b'v', b'v' => b'b', b'd' => b'h', b'h' => b'd',
        other => other,
    }
}

pub fn reverse_complement(seq: &str) -> String {
    seq.bytes().rev().map(|b| complement_base(b) as char).collect()
}

/// Fraction of G and C among the bases (0.0 for an empty sequence).
pub fn gc_fraction(seq: &str) -> f64 {
    if seq.is_empty() {
        return 0.0;
    }
    let gc = seq.bytes().filter(|b| matches!(b, b'G' | b'C' | b'g' | b'c' | b'S' | b's')).count();
    gc as f64 / seq.len() as f64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reverse_complement_handles_iupac() {
        assert_eq!(reverse_complement("ATGCRYN"), "NRYGCAT");
        assert_eq!(reverse_complement("acgT"), "Acgt");
    }

    #[test]
    fn gc() {
        assert_eq!(gc_fraction("GGCC"), 1.0);
        assert_eq!(gc_fraction("ATGC"), 0.5);
        assert_eq!(gc_fraction(""), 0.0);
    }
}
