//! Reading and writing sequence files. The format is detected from the content, not the
//! file extension, so a mislabelled file still opens.

pub mod ab1;
pub mod fasta;
pub mod fastq;
pub mod genbank;
pub mod genbank_writer;
pub mod snapgene;

pub use genbank_writer::write_genbank;

use std::path::Path;

use crate::model::SeqRecord;

#[derive(Debug, thiserror::Error)]
pub enum ReadError {
    #[error("could not read the file: {0}")]
    Io(#[from] std::io::Error),
    #[error("the file is empty")]
    Empty,
    #[error("unrecognised file format: OpenGene can open GenBank (.gb, .gbk), FASTA (.fa, .fasta), SnapGene (.dna) and AB1 trace (.ab1) files")]
    UnknownFormat,
    #[error(transparent)]
    GenBank(#[from] genbank::GenBankError),
    #[error(transparent)]
    Fasta(#[from] fasta::FastaError),
    #[error(transparent)]
    Ab1(#[from] ab1::Ab1Error),
    #[error(transparent)]
    SnapGene(#[from] snapgene::SnapGeneError),
    #[error(transparent)]
    Fastq(#[from] fastq::FastqError),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    GenBank,
    Fasta,
    Fastq,
}

pub fn detect_format(text: &str) -> Option<Format> {
    let first = text.lines().map(str::trim).find(|l| !l.is_empty())?;
    if first.starts_with("LOCUS") {
        Some(Format::GenBank)
    } else if first.starts_with('>') {
        Some(Format::Fasta)
    } else if first.starts_with('@') {
        Some(Format::Fastq)
    } else {
        None
    }
}

/// Parses file contents in any supported format.
pub fn read_str(text: &str) -> Result<Vec<SeqRecord>, ReadError> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    if text.trim().is_empty() {
        return Err(ReadError::Empty);
    }
    match detect_format(text) {
        Some(Format::GenBank) => Ok(genbank::parse_genbank(text)?),
        Some(Format::Fasta) => Ok(fasta::parse_fasta(text)?),
        Some(Format::Fastq) => Ok(fastq::parse_fastq(text)?),
        None => Err(ReadError::UnknownFormat),
    }
}

/// Reads a file from disk. Text that is not valid UTF-8 (old files saved as
/// Latin-1, for example) is read with the bad bytes replaced rather than
/// refused.
pub fn read_path(path: impl AsRef<Path>) -> Result<Vec<SeqRecord>, ReadError> {
    let path = path.as_ref();
    let bytes = std::fs::read(path)?;
    // Trace and SnapGene files are binary, so they are recognised before anything is read as text.
    if ab1::is_ab1(&bytes) {
        let file_name = path.file_name().map(|n| n.to_string_lossy()).unwrap_or_default();
        return Ok(vec![ab1::trace_record(ab1::parse_ab1(&bytes, &file_name)?)]);
    }
    if snapgene::is_snapgene(&bytes) {
        let name = path.file_stem().map(|n| n.to_string_lossy()).unwrap_or_default();
        return Ok(vec![snapgene::parse_snapgene(&bytes, &name)?]);
    }
    read_str(&String::from_utf8_lossy(&bytes))
}
