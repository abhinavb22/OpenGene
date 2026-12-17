//! Parser for GenBank/EMBL feature locations.
//!
//! Handles the forms seen in real files:
//! `100..200`, `467`, `102^103`, `<1..206`, `1..>888`, `(102.110)`,
//! `complement(…)`, `join(…)`, `order(…)`, nested combinations of those,
//! and the non-standard `6000..100` that some tools write for a feature that
//! wraps past the origin of a circular sequence.
//!
//! References into other records (`J00194.1:100..202`) are skipped.

use crate::model::{Location, Span, Strand, Topology};

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("cannot read location `{raw}`: {reason}")]
pub struct LocationError {
    pub raw: String,
    pub reason: String,
}

/// Parses `raw` for a sequence of `seq_len` bases.
pub fn parse_location(raw: &str, seq_len: usize, topology: Topology) -> Result<Location, LocationError> {
    let compact: String = raw.chars().filter(|c| !c.is_whitespace()).collect();
    let fail = |reason: &str| LocationError { raw: raw.to_string(), reason: reason.to_string() };

    let mut parser = Parser { s: compact.as_bytes(), i: 0 };
    let mut spans = parser.location(false).map_err(|r| fail(&r))?;
    if parser.i != parser.s.len() {
        return Err(fail("unexpected text after the location"));
    }

    // Validate against the sequence and unwrap origin-spanning ranges.
    let mut checked = Vec::with_capacity(spans.len());
    for span in spans.drain(..) {
        if span.end > seq_len || span.start > seq_len {
            return Err(fail(&format!("runs past the end of the {seq_len} bp sequence")));
        }
        if span.start > span.end {
            if topology != Topology::Circular {
                return Err(fail("start is after end on a linear sequence"));
            }
            // Biological order: for forward strand the piece at the end of the
            // sequence comes first; for reverse strand the piece at the start does.
            let tail = Span { end: seq_len, partial_end: false, ..span.clone() };
            let head = Span { start: 0, partial_start: false, ..span };
            if tail.strand == Strand::Forward {
                checked.extend([tail, head]);
            } else {
                checked.extend([head, tail]);
            }
        } else {
            checked.push(span);
        }
    }
    if checked.is_empty() {
        return Err(fail("no part of it lies on this sequence"));
    }
    Ok(Location { spans: checked, raw: raw.trim().to_string() })
}

struct Parser<'a> {
    s: &'a [u8],
    i: usize,
}

impl Parser<'_> {
    fn peek(&self) -> Option<u8> {
        self.s.get(self.i).copied()
    }

    fn eat(&mut self, text: &str) -> bool {
        if self.s[self.i..].starts_with(text.as_bytes()) {
            self.i += text.len();
            true
        } else {
            false
        }
    }

    fn expect(&mut self, text: &str) -> Result<(), String> {
        if self.eat(text) {
            Ok(())
        } else {
            Err(format!("expected `{text}` at character {}", self.i + 1))
        }
    }

    /// `reverse` is true inside an odd number of `complement(…)`.
    fn location(&mut self, reverse: bool) -> Result<Vec<Span>, String> {
        if self.eat("complement(") {
            let mut inner = self.location(!reverse)?;
            self.expect(")")?;
            // complement(join(a,b)) reads b then a in the 5'→3' direction.
            inner.reverse();
            return Ok(inner);
        }
        for op in ["join(", "order(", "bond(", "one-of("] {
            if self.eat(op) {
                let mut spans = self.location(reverse)?;
                while self.eat(",") {
                    spans.extend(self.location(reverse)?);
                }
                self.expect(")")?;
                return Ok(spans);
            }
        }
        self.range(reverse)
    }

    fn range(&mut self, reverse: bool) -> Result<Vec<Span>, String> {
        // A reference into another record, e.g. `J00194.1:100..202`.
        let rest = &self.s[self.i..];
        let token_end = rest
            .iter()
            .position(|&c| c == b',' || c == b')')
            .unwrap_or(rest.len());
        if rest[..token_end].contains(&b':') {
            self.i += token_end;
            return Ok(Vec::new());
        }

        let strand = if reverse { Strand::Reverse } else { Strand::Forward };
        let partial_start = self.eat("<");
        // `>467` on its own: a single base whose true end lies further on.
        let partial_single_end = !partial_start && self.peek() == Some(b'>');
        let first = self.position()?;

        if self.eat("..") {
            let partial_end = self.eat(">");
            let last = self.position()?;
            if first == 0 || last == 0 {
                return Err("positions start at 1".into());
            }
            return Ok(vec![Span { start: first - 1, end: last, strand, partial_start, partial_end }]);
        }
        if self.eat("^") {
            // A site between two bases, e.g. a cut site. Zero length.
            let _second = self.position()?;
            return Ok(vec![Span { start: first, end: first, strand, partial_start, partial_end: false }]);
        }
        if first == 0 {
            return Err("positions start at 1".into());
        }
        Ok(vec![Span { start: first - 1, end: first, strand, partial_start, partial_end: partial_single_end }])
    }

    /// A single position: `123`, `>123`, or the old uncertain form `(102.110)`,
    /// which is read as its lower bound.
    fn position(&mut self) -> Result<usize, String> {
        if self.eat("(") {
            let low = self.number()?;
            if self.eat(".") {
                let _high = self.number()?;
            }
            self.expect(")")?;
            return Ok(low);
        }
        self.eat(">");
        self.eat("<");
        self.number()
    }

    fn number(&mut self) -> Result<usize, String> {
        let start = self.i;
        while self.peek().is_some_and(|c| c.is_ascii_digit()) {
            self.i += 1;
        }
        if start == self.i {
            return Err(format!("expected a number at character {}", start + 1));
        }
        std::str::from_utf8(&self.s[start..self.i])
            .unwrap()
            .parse()
            .map_err(|_| "number is too large".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spans(raw: &str) -> Vec<(usize, usize, Strand)> {
        parse_location(raw, 6463, Topology::Circular)
            .unwrap()
            .spans
            .into_iter()
            .map(|s| (s.start, s.end, s.strand))
            .collect()
    }

    use Strand::{Forward as F, Reverse as R};

    #[test]
    fn simple_range_is_zero_based_end_exclusive() {
        assert_eq!(spans("5433..6293"), vec![(5432, 6293, F)]);
    }

    #[test]
    fn complement() {
        assert_eq!(spans("complement(3507..4310)"), vec![(3506, 4310, R)]);
    }

    #[test]
    fn single_base_and_between() {
        assert_eq!(spans("467"), vec![(466, 467, F)]);
        assert_eq!(spans("102^103"), vec![(102, 102, F)]);
    }

    #[test]
    fn join_keeps_written_order() {
        assert_eq!(spans("join(6000..6463,1..100)"), vec![(5999, 6463, F), (0, 100, F)]);
    }

    #[test]
    fn complement_of_join_reverses_order() {
        assert_eq!(spans("complement(join(10..20,30..40))"), vec![(29, 40, R), (9, 20, R)]);
        assert_eq!(
            spans("join(complement(30..40),complement(10..20))"),
            vec![(29, 40, R), (9, 20, R)]
        );
    }

    #[test]
    fn fuzzy_ends() {
        let loc = parse_location("<1..>206", 6463, Topology::Circular).unwrap();
        assert!(loc.spans[0].partial_start);
        assert!(loc.spans[0].partial_end);
        assert_eq!((loc.spans[0].start, loc.spans[0].end), (0, 206));
        assert_eq!(spans("(102.110)..200"), vec![(101, 200, F)]);
    }

    #[test]
    fn wrapped_range_on_circular_is_split() {
        assert_eq!(spans("6000..100"), vec![(5999, 6463, F), (0, 100, F)]);
        assert_eq!(spans("complement(6000..100)"), vec![(0, 100, R), (5999, 6463, R)]);
    }

    #[test]
    fn wrapped_range_on_linear_is_an_error() {
        assert!(parse_location("6000..100", 6463, Topology::Linear).is_err());
    }

    #[test]
    fn line_breaks_inside_location_are_ignored() {
        assert_eq!(spans("join(1..10,\n                     20..30)"), vec![(0, 10, F), (19, 30, F)]);
    }

    #[test]
    fn remote_references_are_skipped() {
        assert_eq!(spans("join(J00194.1:100..202,1..10)"), vec![(0, 10, F)]);
    }

    #[test]
    fn rejects_garbage_and_out_of_range() {
        assert!(parse_location("abc", 100, Topology::Linear).is_err());
        assert!(parse_location("1..200", 100, Topology::Linear).is_err());
        assert!(parse_location("join(1..10", 100, Topology::Linear).is_err());
    }
}
