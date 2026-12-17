//! Reading the trace files a Sanger sequencer writes (`.ab1`).
//!
//! An AB1 file is in Applied Biosystems' ABIF container format: a small header,
//! then a directory of tagged entries, then the data those entries point at.
//! Everything is big-endian. The entries that matter here are
//!
//! | Tag | What it holds |
//! | --- | --- |
//! | `FWO_` | which base each of the four dye channels stands for, e.g. `GATC` |
//! | `DATA` 9–12 | the four channels of the processed chromatogram |
//! | `PBAS` | the bases the machine called, one character each |
//! | `PCON` | how sure it was of each call (a phred score) |
//! | `PLOC` | where each called base sits in the channel data |
//! | `SMPL` | the sample's name, as typed when the run was set up |
//!
//! Tags come numbered: `PBAS1` is what the basecaller produced and `PBAS2` what
//! the software settled on, so 2 is preferred where both are there.

use crate::model::{Channels, SeqRecord, Topology, Trace};

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum Ab1Error {
    #[error("this is not an AB1 trace file")]
    NotAb1,
    #[error("the trace file is damaged: {0}")]
    Damaged(&'static str),
}

/// True if these bytes open an AB1 file.
pub fn is_ab1(bytes: &[u8]) -> bool {
    magic_at(bytes).is_some()
}

/// Some files keep a 128-byte MacBinary header in front of the ABIF one.
fn magic_at(bytes: &[u8]) -> Option<usize> {
    [0usize, 128]
        .into_iter()
        .find(|&at| bytes.len() > at + 4 && &bytes[at..at + 4] == b"ABIF")
}

struct Entry {
    tag: [u8; 4],
    number: i32,
    kind: u16,
    count: usize,
    size: usize,
    /// Where the data starts, already resolved: entries of four bytes or fewer
    /// keep their data in the offset field itself.
    offset: usize,
}

const ENTRY_SIZE: usize = 28;

fn be16(bytes: &[u8], at: usize) -> u16 {
    u16::from_be_bytes([bytes[at], bytes[at + 1]])
}

fn be32(bytes: &[u8], at: usize) -> u32 {
    u32::from_be_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]])
}

/// Reads one 28-byte directory entry at `at`.
fn entry_at(bytes: &[u8], at: usize) -> Option<Entry> {
    let raw = bytes.get(at..at + ENTRY_SIZE)?;
    let size = be32(raw, 16) as usize;
    // Four bytes or fewer live in the offset field rather than being pointed at.
    let offset = if size <= 4 { at + 20 } else { be32(raw, 20) as usize };
    Some(Entry {
        tag: [raw[0], raw[1], raw[2], raw[3]],
        number: be32(raw, 4) as i32,
        kind: be16(raw, 8),
        count: be32(raw, 12) as usize,
        size,
        offset,
    })
}

/// The bytes an entry points at, or `None` if it points outside the file.
fn data<'a>(bytes: &'a [u8], entry: &Entry) -> Option<&'a [u8]> {
    bytes.get(entry.offset..entry.offset.checked_add(entry.size)?)
}

fn find<'a>(entries: &'a [Entry], tag: &str, number: i32) -> Option<&'a Entry> {
    entries
        .iter()
        .find(|e| e.tag == tag.as_bytes() && e.number == number)
}

/// The numbered entry the software settled on, falling back to the one the
/// basecaller produced.
fn preferred<'a>(entries: &'a [Entry], tag: &str) -> Option<&'a Entry> {
    find(entries, tag, 2).or_else(|| find(entries, tag, 1))
}

fn text(bytes: &[u8], entry: &Entry) -> Option<String> {
    let raw = data(bytes, entry)?;
    let raw = match entry.kind {
        18 => raw.get(1..1 + *raw.first()? as usize)?, // pString: a length byte, then the text
        19 => raw.split(|b| *b == 0).next()?,          // cString: text up to a zero byte
        _ => raw,
    };
    let text = String::from_utf8_lossy(raw).trim().to_string();
    Some(text).filter(|t| !t.is_empty())
}

fn shorts(bytes: &[u8], entry: &Entry) -> Vec<i16> {
    let Some(raw) = data(bytes, entry) else { return Vec::new() };
    let (pairs, _) = raw.as_chunks::<2>();
    pairs.iter().take(entry.count).map(|c| i16::from_be_bytes(*c)).collect()
}

/// A date entry: a two-byte year, then month and day.
fn date(bytes: &[u8], entry: &Entry) -> Option<String> {
    let raw = data(bytes, entry)?;
    (raw.len() >= 4).then(|| format!("{:04}-{:02}-{:02}", be16(raw, 0), raw[2], raw[3]))
}

/// A time entry: hour, minute, second, hundredth.
fn time(bytes: &[u8], entry: &Entry) -> Option<String> {
    let raw = data(bytes, entry)?;
    (raw.len() >= 3).then(|| format!("{:02}:{:02}:{:02}", raw[0], raw[1], raw[2]))
}

/// Reads an AB1 file. `file_name` only names the read when the file itself
/// carries no sample name.
pub fn parse_ab1(bytes: &[u8], file_name: &str) -> Result<Trace, Ab1Error> {
    let start = magic_at(bytes).ok_or(Ab1Error::NotAb1)?;
    // The header's own directory entry says where the directory is and how
    // many entries it holds.
    let root = entry_at(bytes, start + 6).ok_or(Ab1Error::Damaged("no directory"))?;
    let entries: Vec<Entry> = (0..root.count)
        .filter_map(|i| entry_at(bytes, root.offset + i * ENTRY_SIZE))
        .collect();
    if entries.is_empty() {
        return Err(Ab1Error::Damaged("the directory is empty"));
    }

    let bases = preferred(&entries, "PBAS")
        .and_then(|e| text(bytes, e))
        .ok_or(Ab1Error::Damaged("it holds no called bases"))?;
    let sequence: String = bases
        .chars()
        .filter(|c| c.is_ascii_alphabetic() || *c == '-')
        .map(|c| c.to_ascii_uppercase())
        .collect();

    let quality = preferred(&entries, "PCON")
        .and_then(|e| data(bytes, e))
        .map(|raw| raw.to_vec())
        .unwrap_or_default();
    let peaks = preferred(&entries, "PLOC")
        .map(|e| shorts(bytes, e).iter().map(|p| (*p).max(0) as u32).collect())
        .unwrap_or_default();

    // FWO_ says which base each of the four channels stands for.
    let order = find(&entries, "FWO_", 1)
        .and_then(|e| text(bytes, e))
        .unwrap_or_else(|| "GATC".to_string());
    let mut channels = Channels::default();
    for (i, base) in order.chars().take(4).enumerate() {
        // 9–12 are the processed channels; 1–4 the raw ones, used if that is all there is.
        let entry = find(&entries, "DATA", 9 + i as i32).or_else(|| find(&entries, "DATA", 1 + i as i32));
        let Some(entry) = entry else { continue };
        let samples: Vec<u16> = shorts(bytes, entry).iter().map(|v| (*v).max(0) as u16).collect();
        match base.to_ascii_uppercase() {
            'A' => channels.a = samples,
            'C' => channels.c = samples,
            'G' => channels.g = samples,
            'T' => channels.t = samples,
            _ => {}
        }
    }
    // A channel the file left out is drawn flat rather than missing.
    let width = channels.a.len().max(channels.c.len()).max(channels.g.len()).max(channels.t.len());
    for channel in [&mut channels.a, &mut channels.c, &mut channels.g, &mut channels.t] {
        channel.resize(width, 0);
    }

    let machine = find(&entries, "MODL", 1)
        .and_then(|e| text(bytes, e))
        .or_else(|| find(&entries, "MCHN", 1).and_then(|e| text(bytes, e)));
    let run = find(&entries, "RUND", 1).and_then(|e| date(bytes, e)).map(|day| {
        match find(&entries, "RUNT", 1).and_then(|e| time(bytes, e)) {
            Some(clock) => format!("{day} {clock}"),
            None => day,
        }
    });
    let name = find(&entries, "SMPL", 1)
        .and_then(|e| text(bytes, e))
        .unwrap_or_else(|| file_name.trim_end_matches(".ab1").to_string());

    Ok(Trace { name, sequence, quality, peaks, channels, machine, run })
}

/// Wraps a read up as a record, so a trace opens in a window like any other
/// sequence — linear, with the called bases as its sequence.
pub fn trace_record(trace: Trace) -> SeqRecord {
    let definition = match (&trace.machine, &trace.run) {
        (Some(machine), Some(run)) => Some(format!("Sanger trace, {machine}, {run}")),
        (Some(machine), None) => Some(format!("Sanger trace, {machine}")),
        (None, Some(run)) => Some(format!("Sanger trace, {run}")),
        (None, None) => Some("Sanger trace".to_string()),
    };
    SeqRecord {
        name: trace.name.clone(),
        definition,
        accession: None,
        molecule: Some("DNA".to_string()),
        topology: Topology::Linear,
        sequence: trace.sequence.clone(),
        features: Vec::new(),
        primers: Vec::new(),
        header: None,
        warnings: Vec::new(),
        trace: Some(trace),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Builds an ABIF file the way a sequencer would, so the reader is tested
    /// against the layout rather than against itself.
    struct Tagged {
        tag: &'static str,
        number: i32,
        kind: u16,
        elem_size: u16,
        count: usize,
        data: Vec<u8>,
    }

    #[derive(Default)]
    struct Ab1Builder {
        entries: Vec<Tagged>,
    }

    impl Ab1Builder {
        fn add(mut self, tag: &'static str, number: i32, kind: u16, elem_size: u16, count: usize, data: Vec<u8>) -> Self {
            self.entries.push(Tagged { tag, number, kind, elem_size, count, data });
            self
        }

        fn chars(self, tag: &'static str, number: i32, text: &str) -> Self {
            self.add(tag, number, 2, 1, text.len(), text.as_bytes().to_vec())
        }

        fn shorts(self, tag: &'static str, number: i32, values: &[i16]) -> Self {
            let data = values.iter().flat_map(|v| v.to_be_bytes()).collect::<Vec<u8>>();
            self.add(tag, number, 4, 2, values.len(), data)
        }

        fn build(self, lead: usize) -> Vec<u8> {
            let dir_at = lead + 6 + ENTRY_SIZE;
            let mut head = vec![0u8; lead];
            head.extend_from_slice(b"ABIF");
            head.extend_from_slice(&101i16.to_be_bytes());
            let root = entry_bytes("tdir", 1, 1023, 28, self.entries.len(), self.entries.len() * ENTRY_SIZE, dir_at as u32);
            head.extend_from_slice(&root);

            let mut dir = Vec::new();
            let mut blob = Vec::new();
            let blob_at = dir_at + self.entries.len() * ENTRY_SIZE;
            for Tagged { tag, number, kind, elem_size, count, data } in &self.entries {
                let offset = if data.len() <= 4 {
                    // Four bytes or fewer sit in the offset field itself.
                    let mut padded = data.clone();
                    padded.resize(4, 0);
                    u32::from_be_bytes([padded[0], padded[1], padded[2], padded[3]])
                } else {
                    let at = (blob_at + blob.len()) as u32;
                    blob.extend_from_slice(data);
                    at
                };
                dir.extend_from_slice(&entry_bytes(tag, *number, *kind, *elem_size, *count, data.len(), offset));
            }
            [head, dir, blob].concat()
        }
    }

    fn entry_bytes(tag: &str, number: i32, kind: u16, elem_size: u16, count: usize, size: usize, offset: u32) -> Vec<u8> {
        let mut out = Vec::with_capacity(ENTRY_SIZE);
        out.extend_from_slice(tag.as_bytes());
        out.extend_from_slice(&number.to_be_bytes());
        out.extend_from_slice(&kind.to_be_bytes());
        out.extend_from_slice(&elem_size.to_be_bytes());
        out.extend_from_slice(&(count as u32).to_be_bytes());
        out.extend_from_slice(&(size as u32).to_be_bytes());
        out.extend_from_slice(&offset.to_be_bytes());
        out.extend_from_slice(&0u32.to_be_bytes());
        out
    }

    /// A run of eight bases, with the four channels given values that say
    /// which channel they are: the G channel counts 900, 901, …
    fn sample_file(lead: usize) -> Vec<u8> {
        let channel = |mark: i16| (0..40).map(|i| mark + i).collect::<Vec<i16>>();
        Ab1Builder::default()
            .chars("FWO_", 1, "GATC")
            .chars("PBAS", 2, "ACGTNNAC")
            .add("PCON", 2, 1, 1, 8, vec![40, 40, 30, 20, 5, 5, 30, 40])
            .shorts("PLOC", 2, &[4, 9, 14, 19, 24, 29, 34, 39])
            .shorts("DATA", 9, &channel(900))
            .shorts("DATA", 10, &channel(1000))
            .shorts("DATA", 11, &channel(1100))
            .shorts("DATA", 12, &channel(1200))
            .add("SMPL", 1, 18, 1, 4, vec![3, b'p', b'1', b'2'])
            .add("MODL", 1, 19, 1, 7, b"3730xl\0".to_vec())
            .add("RUND", 1, 10, 4, 1, vec![0x07, 0xEA, 12, 14])
            .add("RUNT", 1, 11, 4, 1, vec![9, 30, 15, 0])
            .build(lead)
    }

    #[test]
    fn reads_the_bases_and_how_sure_the_machine_was() {
        let trace = parse_ab1(&sample_file(0), "run.ab1").unwrap();
        assert_eq!(trace.sequence, "ACGTNNAC");
        assert_eq!(trace.quality, vec![40, 40, 30, 20, 5, 5, 30, 40]);
        assert_eq!(trace.peaks, vec![4, 9, 14, 19, 24, 29, 34, 39]);
    }

    #[test]
    fn puts_each_channel_under_the_base_its_dye_stands_for() {
        let trace = parse_ab1(&sample_file(0), "run.ab1").unwrap();
        // FWO_ says the channels are G, A, T, C in that order, so the second
        // one (DATA10, counting from 1000) is the A channel, not the C one.
        assert_eq!(trace.channels.g[0], 900);
        assert_eq!(trace.channels.a[0], 1000);
        assert_eq!(trace.channels.t[0], 1100);
        assert_eq!(trace.channels.c[0], 1200);
        assert_eq!(trace.channels.len(), 40);
    }

    #[test]
    fn takes_the_sample_name_and_the_run_from_the_file() {
        let trace = parse_ab1(&sample_file(0), "run.ab1").unwrap();
        assert_eq!(trace.name, "p12");
        assert_eq!(trace.machine.as_deref(), Some("3730xl"));
        assert_eq!(trace.run.as_deref(), Some("2026-12-14 09:30:15"));
    }

    #[test]
    fn falls_back_to_the_file_name_when_no_sample_was_typed() {
        let bytes = Ab1Builder::default().chars("PBAS", 1, "ACGT").build(0);
        let trace = parse_ab1(&bytes, "plate-a-well-3.ab1").unwrap();
        assert_eq!(trace.name, "plate-a-well-3");
        // PBAS1 is the basecaller's own output, used when there is no edited one.
        assert_eq!(trace.sequence, "ACGT");
        assert!(trace.quality.is_empty());
    }

    #[test]
    fn prefers_what_the_software_settled_on() {
        let bytes = Ab1Builder::default()
            .chars("PBAS", 1, "ACGT")
            .chars("PBAS", 2, "ACGTTTTT")
            .build(0);
        assert_eq!(parse_ab1(&bytes, "x.ab1").unwrap().sequence, "ACGTTTTT");
    }

    #[test]
    fn reads_past_a_macbinary_header() {
        let trace = parse_ab1(&sample_file(128), "run.ab1").unwrap();
        assert_eq!(trace.sequence, "ACGTNNAC");
    }

    #[test]
    fn turns_down_other_files() {
        assert_eq!(parse_ab1(b"LOCUS       pUC19", "x.gbk").unwrap_err(), Ab1Error::NotAb1);
        assert!(!is_ab1(b">a\nACGT\n"));
        assert!(is_ab1(&sample_file(0)));
    }

    #[test]
    fn says_so_when_there_are_no_bases_to_read() {
        let bytes = Ab1Builder::default().chars("FWO_", 1, "GATC").build(0);
        assert!(matches!(parse_ab1(&bytes, "x.ab1"), Err(Ab1Error::Damaged(_))));
    }

    #[test]
    fn a_trace_opens_as_a_linear_record() {
        let record = trace_record(parse_ab1(&sample_file(0), "run.ab1").unwrap());
        assert_eq!(record.name, "p12");
        assert_eq!(record.sequence, "ACGTNNAC");
        assert_eq!(record.topology, Topology::Linear);
        assert_eq!(record.definition.as_deref(), Some("Sanger trace, 3730xl, 2026-12-14 09:30:15"));
        assert_eq!(record.trace.unwrap().peaks.len(), 8);
    }

    #[test]
    fn a_short_entry_is_read_out_of_the_entry_itself() {
        // FWO_ is exactly four bytes, so the file keeps it in the offset field.
        let bytes = sample_file(0);
        let root = entry_at(&bytes, 6).unwrap();
        let fwo = (0..root.count)
            .filter_map(|i| entry_at(&bytes, root.offset + i * ENTRY_SIZE))
            .find(|e| &e.tag == b"FWO_")
            .unwrap();
        assert_eq!(data(&bytes, &fwo).unwrap(), b"GATC");
    }
}
