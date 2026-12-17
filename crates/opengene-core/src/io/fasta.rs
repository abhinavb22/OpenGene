//! Reader for FASTA files (`.fa`, `.fasta`, `.fna`, …).

use crate::model::{SeqRecord, Topology};

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum FastaError {
    #[error("this does not look like a FASTA file: it should start with a `>` header line")]
    NoHeader,
}

/// Reads every record in a FASTA file. FASTA has no topology field, so
/// records are linear.
pub fn parse_fasta(text: &str) -> Result<Vec<SeqRecord>, FastaError> {
    let mut records: Vec<SeqRecord> = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if let Some(header) = line.strip_prefix('>') {
            let (name, definition) = match header.trim().split_once(char::is_whitespace) {
                Some((n, d)) => (n.to_string(), Some(d.trim().to_string())),
                None => (header.trim().to_string(), None),
            };
            records.push(SeqRecord {
                name: if name.is_empty() { "untitled".into() } else { name },
                definition,
                accession: None,
                molecule: None,
                topology: Topology::Linear,
                sequence: String::new(),
                features: Vec::new(),
                primers: Vec::new(),
                header: None,
                warnings: Vec::new(),
                trace: None,
            });
        } else if line.is_empty() || line.starts_with(';') {
            continue;
        } else if let Some(record) = records.last_mut() {
            record
                .sequence
                .extend(line.chars().filter(char::is_ascii_alphabetic).map(|c| c.to_ascii_uppercase()));
        } else {
            return Err(FastaError::NoHeader);
        }
    }
    if records.is_empty() {
        return Err(FastaError::NoHeader);
    }
    Ok(records)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_sample_fasta() {
        let text = include_str!("../../../../sample/YH3VWY_1_sample_1.fasta");
        let recs = parse_fasta(text).unwrap();
        assert_eq!(recs.len(), 1);
        assert_eq!(recs[0].name, "sample_1");
        assert_eq!(recs[0].sequence.len(), 6463);
    }

    #[test]
    fn multiple_records_with_descriptions() {
        let recs = parse_fasta(">a first one\nacgt\nAC\n\n>b\nGG\n").unwrap();
        assert_eq!(recs[0].definition.as_deref(), Some("first one"));
        assert_eq!(recs[0].sequence, "ACGTAC");
        assert_eq!(recs[1].sequence, "GG");
    }

    #[test]
    fn rejects_text_without_header() {
        assert_eq!(parse_fasta("ACGT\n"), Err(FastaError::NoHeader));
    }
}
