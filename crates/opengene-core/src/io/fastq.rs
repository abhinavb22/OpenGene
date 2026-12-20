//! Reader for FASTQ files (`.fastq`, `.fq`), as long-read sequencing
//! services hand them out. Quality lines are dropped: only the bases are
//! kept, one linear record per read.

use crate::model::SeqRecord;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum FastqError {
    #[error("this does not look like a FASTQ file: records should start with an `@` header line")]
    NoHeader,
}

/// Reads every record in a FASTQ file.
pub fn parse_fastq(text: &str) -> Result<Vec<SeqRecord>, FastqError> {
    let mut lines = text.lines().map(str::trim).filter(|l| !l.is_empty());
    let mut fasta = String::new();
    while let Some(header) = lines.next() {
        let header = header.strip_prefix('@').ok_or(FastqError::NoHeader)?;
        let bases = lines.next().unwrap_or_default();
        lines.next(); // `+`
        lines.next(); // qualities
        fasta.push('>');
        fasta.push_str(header);
        fasta.push('\n');
        fasta.push_str(bases);
        fasta.push('\n');
    }
    super::fasta::parse_fasta(&fasta).map_err(|_| FastqError::NoHeader)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_each_record_and_drops_the_qualities() {
        let records = parse_fastq("@read1 extra\nACGT\n+\nIIII\n@read2\nggcc\n+\n!!!!\n").unwrap();
        assert_eq!(records.len(), 2);
        assert_eq!((records[0].name.as_str(), records[0].sequence.as_str()), ("read1", "ACGT"));
        assert_eq!(records[1].sequence, "GGCC");
    }
}
