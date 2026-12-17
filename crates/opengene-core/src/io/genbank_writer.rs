//! Writer for GenBank flat files.
//!
//! Writes what OpenGene holds: the header lines read from the file (or a
//! minimal header for a new record), the features, the primers and the
//! sequence. Primers are written as `primer_bind` features covering the bases
//! they anneal to, with the whole primer, 5′ tail included, in the note:
//!
//! ```text
//!      primer_bind     1043..1062
//!                      /label=M13-fwd
//!                      /note="color: black; sequence: gaattcTGTAAAACGACGGCCAGT"
//! ```
//!
//! The tail is written in lower case; readers that only know `primer_bind`
//! still see where the primer binds.

use std::time::{SystemTime, UNIX_EPOCH};

use crate::location::parse_location;
use crate::model::{Feature, Location, Primer, Qualifier, SeqRecord, Span, Strand, Topology};

/// Lines are at most this wide.
const WIDTH: usize = 79;
const INDENT: &str = "                     "; // 21 spaces

/// Qualifiers whose values are written without quotes.
const UNQUOTED: [&str; 10] = [
    "anticodon",
    "citation",
    "codon_start",
    "compare",
    "direction",
    "estimated_length",
    "number",
    "rpt_type",
    "rpt_unit_range",
    "transl_table",
];

/// The record as GenBank text.
pub fn write_genbank(record: &SeqRecord) -> String {
    let mut out = String::new();
    let len = record.sequence.len();
    let molecule = record.molecule.as_deref().unwrap_or("DNA");
    let topology = match record.topology {
        Topology::Circular => "circular",
        Topology::Linear => "linear",
    };
    let name: String = record.name.split_whitespace().collect::<Vec<_>>().join("_");
    out.push_str(&format!(
        "LOCUS       {:<16} {:>11} bp    {:<7} {:<8} SYN {}\n",
        if name.is_empty() { "untitled" } else { &name },
        len,
        molecule,
        topology,
        today()
    ));

    match &record.header {
        Some(header) => {
            for line in header.lines() {
                out.push_str(line);
                out.push('\n');
            }
        }
        None => {
            let definition = record.definition.as_deref().unwrap_or(".");
            push_wrapped(&mut out, "DEFINITION  ", "            ", definition, false);
            out.push_str(&format!("ACCESSION   {}\n", record.accession.as_deref().unwrap_or(".")));
            out.push_str("KEYWORDS    .\nSOURCE      synthetic DNA construct\n  ORGANISM  synthetic DNA construct\n");
        }
    }

    out.push_str("FEATURES             Location/Qualifiers\n");
    for feature in &record.features {
        write_feature(&mut out, &feature.kind, &location_text(&feature.location, record), &feature_qualifiers(feature));
    }
    for primer in &record.primers {
        let (location, qualifiers) = primer_feature(primer, len);
        write_feature(&mut out, "primer_bind", &location, &qualifiers);
    }

    out.push_str("ORIGIN\n");
    let lower = record.sequence.to_ascii_lowercase();
    for (row, chunk) in lower.as_bytes().chunks(60).enumerate() {
        out.push_str(&format!("{:>9}", row * 60 + 1));
        for group in chunk.chunks(10) {
            out.push(' ');
            out.push_str(std::str::from_utf8(group).unwrap_or(""));
        }
        out.push('\n');
    }
    out.push_str("//\n");
    out
}

/// A feature's qualifiers, with a /label added when its name was changed in
/// OpenGene and nothing in the file says it.
fn feature_qualifiers(feature: &Feature) -> Vec<Qualifier> {
    let mut qualifiers = feature.qualifiers.clone();
    let named = Feature::new(feature.kind.clone(), feature.location.clone(), qualifiers.clone()).label;
    if named != feature.label && !feature.label.is_empty() {
        qualifiers.retain(|q| q.key != "label");
        qualifiers.insert(0, Qualifier { key: "label".into(), value: Some(feature.label.clone()) });
    }
    qualifiers
}

/// The location as written in the file when it still says the same thing,
/// otherwise written afresh from the spans.
fn location_text(location: &Location, record: &SeqRecord) -> String {
    let raw: String = location.raw.chars().filter(|c| !c.is_whitespace()).collect();
    if !raw.is_empty()
        && parse_location(&raw, record.sequence.len(), record.topology).is_ok_and(|parsed| parsed.spans == location.spans)
    {
        return raw;
    }
    format_spans(&location.spans)
}

fn format_span(span: &Span) -> String {
    if span.end - span.start == 1 && !span.partial_start && !span.partial_end {
        return (span.start + 1).to_string();
    }
    format!(
        "{}{}..{}{}",
        if span.partial_start { "<" } else { "" },
        span.start + 1,
        if span.partial_end { ">" } else { "" },
        span.end
    )
}

/// Spans in biological order, as a GenBank location.
pub fn format_spans(spans: &[Span]) -> String {
    if !spans.is_empty() && spans.iter().all(|s| s.strand == Strand::Reverse) {
        // complement(join(a,b)) lists the spans lowest first: the reverse of
        // their biological order.
        let parts: Vec<String> = spans.iter().rev().map(format_span).collect();
        let inner = if parts.len() == 1 { parts[0].clone() } else { format!("join({})", parts.join(",")) };
        return format!("complement({inner})");
    }
    let parts: Vec<String> = spans
        .iter()
        .map(|s| if s.strand == Strand::Reverse { format!("complement({})", format_span(s)) } else { format_span(s) })
        .collect();
    if parts.len() == 1 { parts[0].clone() } else { format!("join({})", parts.join(",")) }
}

/// A primer as a `primer_bind` location and qualifiers.
fn primer_feature(primer: &Primer, seq_len: usize) -> (String, Vec<Qualifier>) {
    let span = |start: usize, end: usize| Span { start, end, strand: primer.strand, partial_start: false, partial_end: false };
    let mut spans = if primer.end > seq_len {
        vec![span(primer.start, seq_len), span(0, primer.end - seq_len)]
    } else {
        vec![span(primer.start, primer.end)]
    };
    if primer.strand == Strand::Reverse {
        spans.reverse();
    }
    let tail = primer.tail_len();
    let sequence = format!("{}{}", primer.sequence[..tail].to_ascii_lowercase(), &primer.sequence[tail..]);
    let mut qualifiers = vec![Qualifier { key: "label".into(), value: Some(primer.name.clone()) }];
    let mut note = format!("color: black; sequence: {sequence}");
    for q in &primer.qualifiers {
        match (q.key.as_str(), &q.value) {
            ("note", Some(extra)) => note = format!("{extra}; {note}"),
            _ => qualifiers.push(q.clone()),
        }
    }
    qualifiers.push(Qualifier { key: "note".into(), value: Some(note) });
    (format_spans(&spans), qualifiers)
}

fn write_feature(out: &mut String, kind: &str, location: &str, qualifiers: &[Qualifier]) {
    let head = format!("     {kind:<16}");
    // Long locations break after commas.
    let mut line = head;
    for (i, piece) in location.split_inclusive(',').enumerate() {
        if i > 0 && line.len() + piece.len() > WIDTH {
            out.push_str(&line);
            out.push('\n');
            line = INDENT.to_string();
        }
        line.push_str(piece);
    }
    out.push_str(&line);
    out.push('\n');

    for q in qualifiers {
        let text = match &q.value {
            None => format!("/{}", q.key),
            Some(v) if UNQUOTED.contains(&q.key.as_str()) || (!v.is_empty() && v.chars().all(|c| c.is_ascii_digit())) => {
                format!("/{}={}", q.key, v)
            }
            Some(v) => format!("/{}=\"{}\"", q.key, v.replace('"', "\"\"")),
        };
        push_wrapped(out, INDENT, INDENT, &text, q.key == "translation");
    }
}

/// Writes `text` after `first`, continuing on lines that start with `rest`,
/// breaking at spaces where it can (anywhere when `anywhere`).
fn push_wrapped(out: &mut String, first: &str, rest: &str, text: &str, anywhere: bool) {
    let room = WIDTH - first.chars().count();
    let chars: Vec<char> = text.chars().collect();
    let mut start = 0;
    let mut prefix = first;
    loop {
        let remaining = chars.len() - start;
        if remaining <= room {
            out.push_str(prefix);
            out.extend(&chars[start..]);
            out.push('\n');
            return;
        }
        let mut cut = start + room;
        if !anywhere
            && let Some(space) = (start + 1..=cut).rev().find(|&i| chars[i] == ' ')
        {
            cut = space;
        }
        out.push_str(prefix);
        out.extend(&chars[start..cut]);
        out.push('\n');
        start = cut;
        if !anywhere && chars.get(start) == Some(&' ') {
            start += 1;
        }
        prefix = rest;
    }
}

/// Today's date as GenBank writes it: 13-DEC-2026.
fn today() -> String {
    let days = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() / 86_400).unwrap_or(0) as i64;
    // Civil-from-days (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    const MONTHS: [&str; 12] = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
    format!("{day:02}-{}-{year}", MONTHS[(month - 1) as usize])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::io::genbank::{parse_genbank, primer_binding};

    const SAMPLE: &str = include_str!("../../../../sample/YH3VWY_1_sample_1.gbk");

    #[test]
    fn the_sample_survives_a_round_trip() {
        let rec = parse_genbank(SAMPLE).unwrap().remove(0);
        let text = write_genbank(&rec);
        let again = parse_genbank(&text).unwrap().remove(0);
        assert_eq!(again.sequence, rec.sequence);
        assert_eq!(again.topology, rec.topology);
        assert_eq!(again.features, rec.features);
        assert_eq!(again.header, rec.header);
        assert!(again.warnings.is_empty(), "{:?}", again.warnings);
        assert!(text.lines().all(|l| l.chars().count() <= 80), "a line is too long");
        // Writing what was read changes nothing but the LOCUS date.
        assert_eq!(write_genbank(&again), text);
    }

    #[test]
    fn primers_keep_their_5_prime_tails() {
        let mut rec = parse_genbank(SAMPLE).unwrap().remove(0);
        let len = rec.len();
        // The sample may already hold primers of its own; ours come after them.
        let ours = rec.primers.len();
        let fwd_binding = rec.sequence[100..120].to_string();
        rec.primers.push(Primer {
            name: "EcoRI-fwd".into(),
            sequence: format!("CCGGAATTC{fwd_binding}"),
            start: 100,
            end: 120,
            strand: Strand::Forward,
            qualifiers: vec![],
        });
        // A reverse primer across the origin, with a tail.
        let rev = Primer { name: "R-origin".into(), sequence: String::new(), start: len - 8, end: len + 12, strand: Strand::Reverse, qualifiers: vec![] };
        let rev_binding = primer_binding(&rev, &rec.sequence);
        rec.primers.push(Primer { sequence: format!("AAAAGCGGCCGC{rev_binding}"), ..rev });

        let text = write_genbank(&rec);
        assert!(text.contains("     primer_bind     101..120\n                     /label=\"EcoRI-fwd\"\n"));
        // The note wraps; joined up, it holds the whole primer with the tail in lower case.
        let joined = text.replace(&format!("\n{INDENT}"), " ");
        assert!(joined.contains(&format!("/note=\"color: black; sequence: ccggaattc{fwd_binding}\"")), "{joined}");
        assert!(text.contains(&format!("     primer_bind     complement(join({}..{len},1..12))", len - 7)));

        let again = parse_genbank(&text).unwrap().remove(0);
        assert_eq!(again.primers, rec.primers);
        assert_eq!(again.features.len(), rec.features.len(), "primers are not features");
        assert_eq!(again.primers[ours].tail_len(), 9);
        assert_eq!(again.primers[ours + 1].tail_len(), 12);
    }

    #[test]
    fn primer_bind_without_a_sequence_stays_a_feature() {
        let text = "LOCUS       t   20 bp    DNA     linear\nFEATURES             Location/Qualifiers\n     primer_bind     1..10\n                     /label=\"site\"\n     primer_bind     complement(11..20)\n                     /label=P2\n                     /note=\"color: #ff0000; sequence: ttttGTACGTACGT; made in 2024\"\nORIGIN\n        1 acgtacgtac acgtacgtac\n//\n";
        let rec = parse_genbank(text).unwrap().remove(0);
        assert_eq!(rec.features.len(), 1);
        assert_eq!(rec.primers.len(), 1);
        let p = &rec.primers[0];
        assert_eq!((p.name.as_str(), p.sequence.as_str(), p.start, p.end, p.strand), ("P2", "TTTTGTACGTACGT", 10, 20, Strand::Reverse));
        assert_eq!(p.qualifiers, vec![Qualifier { key: "note".into(), value: Some("made in 2024".into()) }]);
        assert_eq!(p.tail_len(), 4);
    }

    #[test]
    fn a_new_record_gets_a_header_and_long_values_wrap() {
        let mut rec = parse_genbank("LOCUS       t   4 bp    DNA     linear\nORIGIN\n        1 acgt\n//\n").unwrap().remove(0);
        rec.header = None;
        rec.definition = Some("a test".into());
        rec.features.push(Feature::new(
            "misc_feature".into(),
            parse_location("1..4", 4, Topology::Linear).unwrap(),
            vec![Qualifier { key: "note".into(), value: Some("word ".repeat(40).trim().into()) }],
        ));
        let text = write_genbank(&rec);
        assert!(text.contains("DEFINITION  a test\n"));
        assert!(text.lines().all(|l| l.chars().count() <= 80));
        let again = parse_genbank(&text).unwrap().remove(0);
        assert_eq!(again.features[0].qualifier("note"), rec.features[0].qualifier("note"));
    }

    #[test]
    fn spans_are_written_in_genbank_order() {
        let s = |start, end, strand| Span { start, end, strand, partial_start: false, partial_end: false };
        assert_eq!(format_spans(&[s(9, 20, Strand::Forward)]), "10..20");
        assert_eq!(format_spans(&[s(4, 5, Strand::Forward)]), "5");
        assert_eq!(format_spans(&[s(50, 60, Strand::Reverse), s(9, 20, Strand::Reverse)]), "complement(join(10..20,51..60))");
        assert_eq!(format_spans(&[s(90, 100, Strand::Forward), s(0, 5, Strand::Forward)]), "join(91..100,1..5)");
        assert_eq!(today().len(), 11);
    }
}
