//! The in-memory representation of a sequence record and its annotations.
//!
//! Coordinates are 0-based and end-exclusive throughout (`start..end`), as in
//! Rust slices. GenBank's 1-based inclusive `5433..6293` becomes `5432..6293`.
//! Convert back to 1-based only when showing positions to people.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Topology {
    Linear,
    Circular,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Strand {
    Forward,
    Reverse,
}

/// One contiguous stretch of a feature, e.g. one exon or one side of a
/// feature that wraps past the origin of a circular sequence.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Span {
    pub start: usize,
    pub end: usize,
    pub strand: Strand,
    /// `<` in GenBank: the true start lies before `start`.
    pub partial_start: bool,
    /// `>` in GenBank: the true end lies after `end`.
    pub partial_end: bool,
}

impl Span {
    pub fn len(&self) -> usize {
        self.end - self.start
    }

    pub fn is_empty(&self) -> bool {
        self.start == self.end
    }
}

/// Where a feature sits. Spans are kept in the order written in the file,
/// which for `complement(join(a,b))` is the biological 5'→3' order (b, a).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Location {
    pub spans: Vec<Span>,
    /// The location exactly as written in the file, kept for round-tripping.
    pub raw: String,
}

impl Location {
    /// Reverse if every span is on the reverse strand; otherwise forward.
    pub fn strand(&self) -> Strand {
        if !self.spans.is_empty() && self.spans.iter().all(|s| s.strand == Strand::Reverse) {
            Strand::Reverse
        } else {
            Strand::Forward
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Qualifier {
    pub key: String,
    /// `None` for flag qualifiers such as `/pseudo`.
    pub value: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Feature {
    /// The GenBank feature key: `CDS`, `promoter`, `rep_origin`, …
    pub kind: String,
    pub location: Location,
    pub qualifiers: Vec<Qualifier>,
    /// A short display name worked out from the qualifiers.
    pub label: String,
    pub strand: Strand,
}

impl Feature {
    pub fn new(kind: String, location: Location, qualifiers: Vec<Qualifier>) -> Self {
        let label = display_label(&kind, &qualifiers);
        let strand = location.strand();
        Feature { kind, location, qualifiers, label, strand }
    }

    pub fn qualifier(&self, key: &str) -> Option<&str> {
        self.qualifiers
            .iter()
            .find(|q| q.key == key)
            .and_then(|q| q.value.as_deref())
    }
}

/// Picks the most human-friendly name a feature has.
fn display_label(kind: &str, qualifiers: &[Qualifier]) -> String {
    const PREFERRED: [&str; 7] = ["label", "gene", "product", "locus_tag", "standard_name", "allele", "note"];
    for key in PREFERRED {
        if let Some(value) = qualifiers
            .iter()
            .find(|q| q.key == key)
            .and_then(|q| q.value.as_deref())
            .map(str::trim)
            .filter(|v| !v.is_empty())
        {
            // Notes can be paragraphs; keep labels short.
            if key == "note" && value.chars().count() > 40 {
                continue;
            }
            return value.to_string();
        }
    }
    kind.to_string()
}

/// The four dye channels, one reading per sample point, named by the base each
/// dye stands for. All four are the same length.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Channels {
    pub a: Vec<u16>,
    pub c: Vec<u16>,
    pub g: Vec<u16>,
    pub t: Vec<u16>,
}

impl Channels {
    pub fn len(&self) -> usize {
        self.a.len()
    }

    pub fn is_empty(&self) -> bool {
        self.a.is_empty()
    }
}

/// One Sanger read: the bases called, and the chromatogram behind them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Trace {
    /// The sample name from the file, or the file's own name if it has none.
    pub name: String,
    /// The called bases, upper case. `N` where the machine could not tell.
    pub sequence: String,
    /// A phred score per base: 20 means a 1-in-100 chance of being wrong.
    pub quality: Vec<u8>,
    /// Where each base sits in the channel data, one entry per base.
    pub peaks: Vec<u32>,
    pub channels: Channels,
    /// The machine the run came off, and when it ran.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub machine: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run: Option<String>,
}

impl Trace {
    pub fn len(&self) -> usize {
        self.sequence.len()
    }

    pub fn is_empty(&self) -> bool {
        self.sequence.is_empty()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeqRecord {
    pub name: String,
    pub definition: Option<String>,
    pub accession: Option<String>,
    /// `DNA`, `RNA`, `mRNA`, … as written in the LOCUS line.
    pub molecule: Option<String>,
    pub topology: Topology,
    /// Upper-case bases.
    pub sequence: String,
    pub features: Vec<Feature>,
    /// Primers on this sequence (`primer_bind` features that carry the
    /// primer's own sequence).
    #[serde(default)]
    pub primers: Vec<Primer>,
    /// The file's header lines between LOCUS and FEATURES (DEFINITION,
    /// REFERENCE, COMMENT, …) exactly as read, so saving keeps them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub header: Option<String>,
    /// Problems found while reading the file that did not stop it loading,
    /// such as a feature whose location could not be understood.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
    /// The chromatogram behind the bases, when the record was read from a
    /// Sanger trace file. GenBank has nowhere to put this, so saving drops it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trace: Option<Trace>,
}

/// An oligo that anneals to the sequence. Its 5′ end may carry bases that are
/// not in the sequence (a tail: restriction site, overlap, tag…); only its
/// 3′ end anneals.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Primer {
    pub name: String,
    /// The whole primer, 5′→3′, upper case.
    pub sequence: String,
    /// Where it anneals: `start..end` on the top strand. On a circular
    /// sequence `end` may run past the length, wrapping to the start.
    pub start: usize,
    pub end: usize,
    /// Forward primers read along the top strand, reverse along the bottom.
    pub strand: Strand,
    /// Other qualifiers from the file, kept when saving.
    #[serde(default)]
    pub qualifiers: Vec<Qualifier>,
}

impl Primer {
    /// Bases at the 5′ end that do not anneal.
    pub fn tail_len(&self) -> usize {
        self.sequence.len().saturating_sub(self.end - self.start)
    }
}

impl SeqRecord {
    pub fn len(&self) -> usize {
        self.sequence.len()
    }

    pub fn is_empty(&self) -> bool {
        self.sequence.is_empty()
    }
}
