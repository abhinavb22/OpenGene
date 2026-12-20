//! Reader for GenBank flat files (`.gb`, `.gbk`, `.genbank`).
//!
//! The format is column-based: section keywords start in column 1, feature
//! keys in column 6, and everything indented to column 22 continues the line
//! above. See the NCBI "GenBank release notes" for the full description.

use crate::location::parse_location;
use crate::model::{Feature, Primer, Qualifier, SeqRecord, Strand, Topology};
use crate::ops::reverse_complement;

/// Column (0-based) where feature locations and qualifiers begin.
const QUALIFIER_INDENT: usize = 21;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum GenBankError {
    #[error("this does not look like a GenBank file: no LOCUS line was found")]
    NoLocus,
    #[error("line {line}: {reason}")]
    Malformed { line: usize, reason: String },
}

/// Reads every record in a GenBank file.
pub fn parse_genbank(text: &str) -> Result<Vec<SeqRecord>, GenBankError> {
    let mut records = Vec::new();
    let mut current: Option<RecordBuilder> = None;

    for (index, raw_line) in text.lines().enumerate() {
        let line_no = index + 1;
        let line = raw_line.trim_end();

        if line.starts_with("LOCUS") {
            if let Some(done) = current.take() {
                records.push(done.finish());
            }
            current = Some(RecordBuilder::from_locus(line));
            continue;
        }
        let Some(record) = current.as_mut() else {
            if line.trim().is_empty() {
                continue;
            }
            return Err(GenBankError::NoLocus);
        };

        if line == "//" {
            records.push(current.take().unwrap().finish());
            continue;
        }
        record
            .feed(line)
            .map_err(|reason| GenBankError::Malformed { line: line_no, reason })?;
    }

    if let Some(done) = current.take() {
        records.push(done.finish());
    }
    if records.is_empty() {
        return Err(GenBankError::NoLocus);
    }
    Ok(records)
}

#[derive(Default, PartialEq)]
enum Section {
    #[default]
    Header,
    Definition,
    Features,
    Origin,
    /// Sections we do not use yet (REFERENCE, COMMENT, …).
    Other,
}

struct RawFeature {
    kind: String,
    location: String,
    qualifiers: Vec<(String, Option<String>)>,
    /// True while a quoted qualifier value is still open across lines.
    open_quote: bool,
}

#[derive(Default)]
struct RecordBuilder {
    name: String,
    declared_len: Option<usize>,
    molecule: Option<String>,
    topology: Option<Topology>,
    definition: Option<String>,
    accession: Option<String>,
    section: Section,
    features: Vec<RawFeature>,
    sequence: String,
    /// Lines between LOCUS and FEATURES, kept verbatim for saving.
    header: Vec<String>,
    seen_features: bool,
}

impl RecordBuilder {
    fn from_locus(line: &str) -> Self {
        let tokens: Vec<&str> = line.split_whitespace().collect();
        let mut builder = RecordBuilder {
            name: tokens.get(1).unwrap_or(&"untitled").to_string(),
            ..Default::default()
        };
        for (i, token) in tokens.iter().enumerate() {
            let lower = token.to_ascii_lowercase();
            match lower.as_str() {
                "circular" => builder.topology = Some(Topology::Circular),
                "linear" => builder.topology = Some(Topology::Linear),
                "bp" | "aa" => {
                    builder.declared_len = tokens.get(i.wrapping_sub(1)).and_then(|t| t.parse().ok());
                    if let Some(next) = tokens.get(i + 1) {
                        let next_lower = next.to_ascii_lowercase();
                        if next_lower != "circular" && next_lower != "linear" {
                            builder.molecule = Some(next.to_string());
                        }
                    }
                }
                _ => {}
            }
        }
        builder
    }

    fn feed(&mut self, line: &str) -> Result<(), String> {
        let starts_section = line.chars().next().is_some_and(|c| !c.is_whitespace());
        if starts_section && (line.starts_with("FEATURES") || line.starts_with("ORIGIN")) {
            self.seen_features = true;
        }
        if !self.seen_features {
            self.header.push(line.to_string());
        }
        if starts_section {
            let (keyword, rest) = split_keyword(line);
            self.section = match keyword {
                "DEFINITION" => {
                    self.definition = Some(rest.to_string());
                    Section::Definition
                }
                "ACCESSION" => {
                    self.accession = rest.split_whitespace().next().map(str::to_string);
                    Section::Other
                }
                "FEATURES" => Section::Features,
                "ORIGIN" => Section::Origin,
                _ => Section::Other,
            };
            return Ok(());
        }

        match self.section {
            Section::Definition => {
                if let Some(def) = self.definition.as_mut() {
                    def.push(' ');
                    def.push_str(line.trim());
                }
            }
            Section::Features => self.feed_feature_line(line)?,
            Section::Origin => self
                .sequence
                .extend(line.chars().filter(char::is_ascii_alphabetic).map(|c| c.to_ascii_uppercase())),
            Section::Header | Section::Other => {}
        }
        Ok(())
    }

    fn feed_feature_line(&mut self, line: &str) -> Result<(), String> {
        let indent = line.len() - line.trim_start().len();
        let content = line.trim_start();

        // A new feature: key in columns 6–20, location from column 22.
        if indent < QUALIFIER_INDENT && !self.features.last().is_some_and(|f| f.open_quote) {
            let (kind, location) = split_keyword(content);
            self.features.push(RawFeature {
                kind: kind.to_string(),
                location: location.to_string(),
                qualifiers: Vec::new(),
                open_quote: false,
            });
            return Ok(());
        }

        let Some(feature) = self.features.last_mut() else {
            return Err("qualifier found before any feature".into());
        };

        if feature.open_quote {
            // Continuation of a quoted value that spans lines.
            let (key, value) = feature.qualifiers.last_mut().unwrap();
            let value = value.get_or_insert_with(String::new);
            // Long values with no spaces of their own are wrapped anywhere, so
            // their lines join with nothing between them.
            if !matches!(key.as_str(), "translation" | "opengene_read" | "opengene_cigar" | "opengene_refcheck") {
                value.push(' ');
            }
            value.push_str(content);
            if count_quotes(content) % 2 == 1 {
                feature.open_quote = false;
            }
            return Ok(());
        }

        if let Some(qualifier) = content.strip_prefix('/') {
            let (key, value) = match qualifier.split_once('=') {
                Some((k, v)) => (k.to_string(), Some(v.to_string())),
                None => (qualifier.to_string(), None),
            };
            feature.open_quote = value
                .as_deref()
                .is_some_and(|v| v.starts_with('"') && count_quotes(v) % 2 == 1);
            feature.qualifiers.push((key, value));
        } else if feature.qualifiers.is_empty() {
            // The location continues over several lines.
            feature.location.push_str(content);
        } else if let Some((_, Some(value))) = feature.qualifiers.last_mut() {
            // An unquoted value that continues (rare, but seen in the wild).
            value.push_str(content);
        }
        Ok(())
    }

    fn finish(self) -> SeqRecord {
        let mut warnings = Vec::new();
        let len = self.sequence.len();
        let topology = self.topology.unwrap_or(Topology::Linear);

        if let Some(declared) = self.declared_len
            && declared != len
        {
            warnings.push(format!(
                "The LOCUS line says {declared} bp but the sequence has {len} bp."
            ));
        }
        if len == 0 {
            warnings.push("This record has no sequence (no ORIGIN section).".into());
        }

        let mut features = Vec::with_capacity(self.features.len());
        let mut primers = Vec::new();
        for raw in self.features {
            let qualifiers: Vec<Qualifier> = raw
                .qualifiers
                .into_iter()
                .map(|(key, value)| Qualifier { key, value: value.map(|v| unquote(&v)) })
                .collect();
            match parse_location(&raw.location, len, topology) {
                Ok(location) => {
                    let feature = Feature::new(raw.kind, location, qualifiers);
                    match primer_from_feature(&feature, len) {
                        Some(primer) => primers.push(primer),
                        None => features.push(feature),
                    }
                }
                Err(err) => {
                    let name = qualifiers
                        .iter()
                        .find(|q| q.key == "label" || q.key == "gene")
                        .and_then(|q| q.value.clone())
                        .unwrap_or_else(|| raw.kind.clone());
                    warnings.push(format!("Skipped feature \"{name}\": {err}"));
                }
            }
        }

        SeqRecord {
            name: self.name,
            definition: self.definition.map(|d| d.trim().to_string()).filter(|d| !d.is_empty() && d != "."),
            accession: self.accession.filter(|a| a != "."),
            molecule: self.molecule,
            topology,
            sequence: self.sequence,
            features,
            primers,
            header: (!self.header.is_empty()).then(|| self.header.join("\n")),
            warnings,
            trace: None,
        }
    }
}

/// A `primer_bind` feature whose note gives the primer's sequence
/// (`sequence: ACGT…`, as SnapGene and OpenGene write it) becomes a primer.
/// The location covers only the part that anneals; the sequence may be
/// longer, with the extra bases at its 5′ end. Other `primer_bind`
/// features (binding sites without a sequence) stay features.
pub(crate) fn primer_from_feature(feature: &Feature, seq_len: usize) -> Option<Primer> {
    if feature.kind != "primer_bind" {
        return None;
    }
    let (note_index, sequence, rest) = feature.qualifiers.iter().enumerate().find_map(|(i, q)| {
        let (seq, rest) = split_primer_note(q.value.as_deref()?)?;
        (q.key == "note").then_some((i, seq, rest))
    })?;
    // One stretch, or two that meet at the origin of a circular sequence.
    let spans = &feature.location.spans;
    let strand = spans.first()?.strand;
    if spans.iter().any(|s| s.strand != strand) {
        return None;
    }
    let (start, end) = match spans.as_slice() {
        [one] => (one.start, one.end),
        [a, b] => {
            let (last, first) = if a.end == seq_len && b.start == 0 { (a, b) } else { (b, a) };
            if last.end != seq_len || first.start != 0 {
                return None;
            }
            (last.start, seq_len + first.end)
        }
        _ => return None,
    };
    if sequence.len() < end - start {
        return None;
    }
    let mut qualifiers = Vec::new();
    for (i, q) in feature.qualifiers.iter().enumerate() {
        if i == note_index {
            if !rest.is_empty() {
                qualifiers.push(Qualifier { key: "note".into(), value: Some(rest.clone()) });
            }
        } else if q.key != "label" {
            qualifiers.push(q.clone());
        }
    }
    let name = feature.qualifier("label").unwrap_or(&feature.label).to_string();
    Some(Primer { name, sequence, start, end, strand, qualifiers })
}

/// `color: black; sequence: gaattcATGACC` → (`GAATTCATGACC`, rest of the note
/// without the colour). None when the note gives no sequence.
pub(crate) fn split_primer_note(note: &str) -> Option<(String, String)> {
    let mut sequence = None;
    let mut rest = Vec::new();
    for part in note.split(';').map(str::trim).filter(|p| !p.is_empty()) {
        if let Some(value) = part.strip_prefix("sequence:") {
            let bases: String = value.trim().chars().filter(|c| !c.is_whitespace()).collect();
            if bases.is_empty() || !bases.chars().all(|c| c.is_ascii_alphabetic()) {
                return None;
            }
            sequence = Some(bases.to_ascii_uppercase());
        } else if !part.starts_with("color:") {
            rest.push(part);
        }
    }
    Some((sequence?, rest.join("; ")))
}

/// The bases a primer anneals to, as the primer reads them (5′→3').
pub fn primer_binding(primer: &Primer, sequence: &str) -> String {
    let len = sequence.len();
    let top: String = (primer.start..primer.end)
        .map(|i| sequence.as_bytes()[i % len.max(1)] as char)
        .collect();
    if primer.strand == Strand::Reverse { reverse_complement(&top) } else { top }
}

/// Splits `KEYWORD   rest of line` into its two parts.
fn split_keyword(line: &str) -> (&str, &str) {
    match line.split_once(char::is_whitespace) {
        Some((keyword, rest)) => (keyword, rest.trim()),
        None => (line, ""),
    }
}

fn count_quotes(s: &str) -> usize {
    s.matches('"').count()
}

/// `"say ""hi"""` → `say "hi"`. Unquoted values are returned unchanged.
fn unquote(value: &str) -> String {
    let trimmed = value.trim();
    if trimmed.len() >= 2 && trimmed.starts_with('"') && trimmed.ends_with('"') {
        trimmed[1..trimmed.len() - 1].replace("\"\"", "\"")
    } else {
        trimmed.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Strand;

    const SAMPLE: &str = include_str!("../../../../sample/YH3VWY_1_sample_1.gbk");

    #[test]
    fn reads_the_sample_plasmid() {
        let records = parse_genbank(SAMPLE).unwrap();
        assert_eq!(records.len(), 1);
        let rec = &records[0];
        assert_eq!(rec.name, "sample_1");
        assert_eq!(rec.topology, Topology::Circular);
        assert_eq!(rec.molecule.as_deref(), Some("DNA"));
        assert_eq!(rec.len(), 6463);
        assert!(rec.sequence.starts_with("TTGAGATCCTTTTTTTCTGC"));
        assert!(rec.sequence.ends_with("GATCAAAGGATCTTC"));
        assert_eq!(rec.features.len(), 18);
        assert!(rec.warnings.is_empty(), "{:?}", rec.warnings);
    }

    #[test]
    fn a_long_unbroken_qualifier_survives_saving_and_reading() {
        // A linked sequencing read is kept as one long qualifier of bases and
        // another of CIGAR letters; neither has a space to wrap at.
        let mut rec = parse_genbank(SAMPLE).unwrap().remove(0);
        let bases: String = "ACGTTGCAAC".repeat(1000);
        let cigar = "120=1X30=3D45=2I200=".repeat(40);
        let location = rec.features[0].location.clone();
        let qualifiers = vec![
            Qualifier { key: "opengene_type".into(), value: Some("seqres".into()) },
            Qualifier { key: "opengene_read".into(), value: Some(bases.clone()) },
            Qualifier { key: "opengene_cigar".into(), value: Some(cigar.clone()) },
        ];
        rec.features.push(Feature::new("misc_feature".into(), location, qualifiers));
        let back = parse_genbank(&crate::write_genbank(&rec)).unwrap().remove(0);
        let f = back.features.last().unwrap();
        assert_eq!(f.kind, "misc_feature");
        assert_eq!(f.qualifier("opengene_read"), Some(bases.as_str()));
        assert_eq!(f.qualifier("opengene_cigar"), Some(cigar.as_str()));
    }

    #[test]
    fn multi_line_unicode_qualifiers_are_joined() {
        let rec = &parse_genbank(SAMPLE).unwrap()[0];
        let amp = rec.features.iter().find(|f| f.label == "AmpR").unwrap();
        assert_eq!(amp.kind, "CDS");
        assert_eq!(amp.strand, Strand::Forward);
        assert_eq!((amp.location.spans[0].start, amp.location.spans[0].end), (5432, 6293));
        assert_eq!(
            amp.qualifier("description"),
            Some("β-lactamase; bla; confers resistance to ampicillin, carbenicillin, and related antibiotics")
        );

        let ura3 = rec.features.iter().find(|f| f.label == "URA3").unwrap();
        assert_eq!(ura3.strand, Strand::Reverse);

        assert!(rec.features.iter().any(|f| f.label == "lacZα (fragment)"));
    }

    #[test]
    fn translation_is_joined_without_spaces_and_flags_have_no_value() {
        let text = "LOCUS       t   12 bp    DNA     linear\nFEATURES             Location/Qualifiers\n     CDS             1..12\n                     /gene=\"abc\"\n                     /pseudo\n                     /translation=\"MKV\n                     LL\"\nORIGIN\n        1 atgaaagtac tg\n//\n";
        let rec = &parse_genbank(text).unwrap()[0];
        let cds = &rec.features[0];
        assert_eq!(cds.qualifier("translation"), Some("MKVLL"));
        assert_eq!(cds.qualifiers[1], Qualifier { key: "pseudo".into(), value: None });
        assert_eq!(cds.label, "abc");
        assert_eq!(rec.sequence, "ATGAAAGTACTG");
        assert_eq!(rec.topology, Topology::Linear);
    }

    #[test]
    fn bad_location_becomes_a_warning_not_a_failure() {
        let text = "LOCUS       t   10 bp    DNA     linear\nFEATURES             Location/Qualifiers\n     gene            5..50\n                     /gene=\"tooLong\"\n     gene            1..4\nORIGIN\n        1 acgtacgtac\n//\n";
        let rec = &parse_genbank(text).unwrap()[0];
        assert_eq!(rec.features.len(), 1);
        assert_eq!(rec.warnings.len(), 1);
        assert!(rec.warnings[0].contains("tooLong"));
    }

    #[test]
    fn multiple_records_and_crlf() {
        let one = "LOCUS       a   4 bp    DNA     linear\r\nORIGIN\r\n        1 acgt\r\n//\r\n";
        let text = format!("{one}{}", one.replace("LOCUS       a", "LOCUS       b"));
        let recs = parse_genbank(&text).unwrap();
        assert_eq!(recs.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), ["a", "b"]);
        assert_eq!(recs[1].sequence, "ACGT");
    }

    #[test]
    fn not_genbank() {
        assert_eq!(parse_genbank(">seq\nACGT\n"), Err(GenBankError::NoLocus));
    }
}
