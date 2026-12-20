//! Reader for SnapGene's binary `.dna` files.
//!
//! Ported from Biopython's `Bio/SeqIO/SnapGeneIO.py` (Biopython 1.88), which is
//! the parser OpenCloning uses for `.dna` files (`SeqIO.parse(handle,
//! "snapgene")`, with `topology == "circular"` making the record circular).
//! That file is Copyright 2017-2019 Damien Goutte-Gattat, distributed under
//! the BSD 3-Clause License (or the Biopython License Agreement).
//!
//! Where OpenGene differs from Biopython, and why:
//! - A primer whose `<Primer>` element carries its `sequence` becomes an
//!   OpenGene [`Primer`] (Biopython drops the sequence and keeps only a
//!   `primer_bind` feature). Without a sequence it stays a `primer_bind`
//!   feature, as in Biopython.
//! - The record is named after the file, as SnapGene names its own GenBank
//!   exports, rather than after the first word of the comment.
//! - A feature or binding site that cannot be read is skipped with a warning
//!   instead of failing the whole file, as the GenBank reader does.
//! - Wrapped reverse-strand features keep OpenGene's span order (the piece at
//!   the origin first), the same as a wrapped feature read from GenBank.
//!
//! A SnapGene file is a run of packets: one type byte, a big-endian `u32`
//! length, then that many bytes of data. The first packet is a cookie that
//! says `SnapGene`; DNA (0x00), primers (0x05), notes (0x06) and features
//! (0x0A) are read; the rest (history, alignments, settings…) are skipped.

use quick_xml::XmlVersion;
use quick_xml::events::Event;
use quick_xml::reader::Reader;

use crate::io::genbank::primer_from_feature;
use crate::location::parse_location;
use crate::model::{Feature, Qualifier, SeqRecord, Strand, Topology};

#[derive(Debug, thiserror::Error)]
pub enum SnapGeneError {
    #[error("the file is not a valid SnapGene file")]
    NotSnapGene,
    #[error("the SnapGene file ends in the middle of a packet")]
    Truncated,
    #[error("the SnapGene file contains more than one DNA packet")]
    MultipleDna,
    #[error("the SnapGene file has no DNA sequence")]
    NoDna,
    #[error("the SnapGene sequence contains characters that are not ASCII")]
    BadSequence,
    #[error("could not read the SnapGene {packet} data: {reason}")]
    Xml { packet: &'static str, reason: String },
}

const COOKIE: u8 = 0x09;
const DNA: u8 = 0x00;
const PRIMERS: u8 = 0x05;
const NOTES: u8 = 0x06;
const FEATURES: u8 = 0x0A;

/// True when `bytes` starts with a SnapGene cookie packet.
pub fn is_snapgene(bytes: &[u8]) -> bool {
    bytes.len() >= 13 && bytes[0] == COOKIE && &bytes[5..13] == b"SnapGene"
}

/// Splits the file into `(type, data)` packets.
fn packets(bytes: &[u8]) -> Result<Vec<(u8, &[u8])>, SnapGeneError> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        let kind = bytes[i];
        let len_bytes = bytes.get(i + 1..i + 5).ok_or(SnapGeneError::Truncated)?;
        let len = u32::from_be_bytes(len_bytes.try_into().expect("four bytes")) as usize;
        let data = bytes.get(i + 5..i + 5 + len).ok_or(SnapGeneError::Truncated)?;
        out.push((kind, data));
        i += 5 + len;
    }
    Ok(out)
}

/// Parses a SnapGene file. `name` is the record's name, normally the file
/// name without its extension. A SnapGene file holds exactly one sequence.
pub fn parse_snapgene(bytes: &[u8], name: &str) -> Result<SeqRecord, SnapGeneError> {
    let packets = packets(bytes)?;
    match packets.first() {
        Some((COOKIE, data)) if data.starts_with(b"SnapGene") => {}
        _ => return Err(SnapGeneError::NotSnapGene),
    }

    // Features need the sequence length, so the DNA packet is read first
    // wherever it sits in the file.
    let mut dna = None;
    for (kind, data) in &packets {
        if *kind == DNA {
            if dna.is_some() {
                return Err(SnapGeneError::MultipleDna);
            }
            let (flags, seq) = data.split_first().ok_or(SnapGeneError::NoDna)?;
            if !seq.is_ascii() {
                return Err(SnapGeneError::BadSequence);
            }
            let sequence = String::from_utf8_lossy(seq).to_ascii_uppercase();
            let topology = if flags & 0x01 != 0 { Topology::Circular } else { Topology::Linear };
            dna = Some((sequence, topology));
        }
    }
    let (sequence, topology) = dna.ok_or(SnapGeneError::NoDna)?;
    if sequence.is_empty() {
        return Err(SnapGeneError::NoDna);
    }

    let mut record = SeqRecord {
        name: name.to_string(),
        definition: None,
        accession: None,
        molecule: Some("DNA".into()),
        topology,
        sequence,
        features: Vec::new(),
        primers: Vec::new(),
        header: None,
        warnings: Vec::new(),
        trace: None,
    };
    for (kind, data) in &packets[1..] {
        match *kind {
            PRIMERS => parse_primers_packet(&parse_xml(data, "primers")?, &mut record),
            NOTES => parse_notes_packet(&parse_xml(data, "notes")?, &mut record),
            FEATURES => parse_features_packet(&parse_xml(data, "features")?, &mut record),
            _ => {}
        }
    }
    Ok(record)
}

// ---------------------------------------------------------------- Packets

/// The notes packet: `<Notes>` with `AccessionNumber`, `Comments`, …
fn parse_notes_packet(xml: &Element, record: &mut SeqRecord) {
    if let Some(acc) = child_value(xml, "AccessionNumber") {
        record.accession = Some(acc);
    }
    if let Some(comment) = child_value(xml, "Comments") {
        let comment = comment.trim().to_string();
        if !comment.is_empty() {
            record.definition = Some(comment);
        }
    }
}

/// The features packet: `<Features>` holding every feature except primers.
fn parse_features_packet(xml: &Element, record: &mut SeqRecord) {
    let len = record.sequence.len();
    for feature in xml.descendants("Feature") {
        let kind = feature.attr("type").unwrap_or_else(|| "misc_feature".into());
        let directionality: i64 = feature
            .attr("directionality")
            .and_then(|d| d.trim().parse().ok())
            .unwrap_or(1);
        let strand = if directionality == 2 { Strand::Reverse } else { Strand::Forward };
        let display = feature.attr("name").unwrap_or_else(|| kind.clone());

        let mut quals = Quals::default();
        let mut ranges = Vec::new();
        let mut subparts = Vec::new();
        let mut n_parts = 0usize;
        let mut bad = None;
        for segment in feature.descendants("Segment") {
            if segment.attr("type").as_deref() == Some("gap") {
                continue;
            }
            let Some(rng) = segment.attr("range") else {
                bad = Some("a segment has no range".to_string());
                break;
            };
            n_parts += 1;
            match parse_range(&rng, len, false) {
                Ok(r) => ranges.extend(r),
                Err(e) => {
                    bad = Some(e);
                    break;
                }
            }
            if let Some(part) = segment.attr("name").filter(|n| !n.is_empty()) {
                subparts.push((n_parts, part));
            }
        }
        if bad.is_none() && ranges.is_empty() {
            bad = Some("missing feature location".into());
        }
        if let Some(reason) = bad {
            record.warnings.push(format!("Skipped feature \"{display}\": {reason}"));
            continue;
        }

        if !subparts.is_empty() {
            // Named subfeatures, numbered from the 5' end of the feature.
            if strand == Strand::Reverse {
                subparts = subparts.into_iter().rev().map(|(i, n)| (n_parts - i + 1, n)).collect();
            }
            let parts: Vec<String> = subparts.iter().map(|(i, n)| format!("{i}:{n}")).collect();
            quals.set("parts", vec![parts.join(";")]);
        }

        for q in feature.descendants("Q") {
            let Some(qname) = q.attr("name") else { continue };
            let mut values = Vec::new();
            for v in q.descendants("V") {
                let value = v.attr("text").or_else(|| v.attr("predef")).or_else(|| v.attr("int"));
                if let Some(value) = value {
                    // Line breaks would break the GenBank layout.
                    values.push(collapse_line_breaks(&value));
                }
            }
            quals.set(&qname, values);
        }

        if let Some(fname) = feature.attr("name").filter(|n| !n.is_empty()) {
            match quals.get("label") {
                None => quals.set("label", vec![fname]),
                Some(labels) if !labels.contains(&fname) => quals.set("name", vec![fname]),
                Some(_) => {}
            }
        }

        match location(&ranges, strand, len, record.topology) {
            Ok(location) => record.features.push(Feature::new(kind, location, quals.flatten())),
            Err(reason) => record.warnings.push(format!("Skipped feature \"{display}\": {reason}")),
        }
    }
}

/// The primers packet: `<Primers>` with a `<Primer>` per oligo and a
/// `<BindingSite>` per place it anneals. As in SnapGene (and Biopython),
/// binding sites weaker than the file's `HybridizationParams` are not shown.
fn parse_primers_packet(xml: &Element, record: &mut SeqRecord) {
    let len = record.sequence.len();
    let mut min_match_length = 0usize;
    let mut min_melting_temp = 0f64;
    for param in xml.descendants("HybridizationParams") {
        min_match_length = param.attr("minContinuousMatchLen").and_then(|v| v.trim().parse().ok()).unwrap_or(0);
        min_melting_temp = param.attr("minMeltingTemperature").and_then(|v| v.trim().parse().ok()).unwrap_or(0.0);
    }

    for primer in xml.descendants("Primer") {
        let name = primer.attr("name").filter(|n| !n.is_empty());
        let sequence = primer.attr("sequence").map(|s| s.split_whitespace().collect::<String>());
        let mut qualifiers = Vec::new();
        if let Some(name) = &name {
            qualifiers.push(Qualifier { key: "label".into(), value: Some(name.clone()) });
        }
        if let Some(seq) = sequence.filter(|s| !s.is_empty()) {
            // The form OpenGene and SnapGene write in GenBank, so the GenBank
            // reader's own rule turns it into a primer.
            qualifiers.push(Qualifier { key: "note".into(), value: Some(format!("sequence: {seq}")) });
        }
        let display = name.clone().unwrap_or_else(|| "primer".into());

        let mut seen: Vec<Vec<(usize, usize)>> = Vec::new();
        for site in primer.descendants("BindingSite") {
            let Some(rng) = site.attr("location") else {
                record.warnings.push(format!("Skipped a binding site of primer \"{display}\": it has no location"));
                continue;
            };
            let strand = if site.attr("boundStrand").as_deref().map(str::trim) == Some("1") {
                Strand::Reverse
            } else {
                Strand::Forward
            };
            let ranges = match parse_range(&rng, len, true) {
                Ok(r) => r,
                Err(reason) => {
                    record.warnings.push(format!("Skipped a binding site of primer \"{display}\": {reason}"));
                    continue;
                }
            };
            let simplified = site.attr("simplified").as_deref().map(str::trim) == Some("1");
            if simplified && seen.contains(&ranges) {
                continue;
            }
            if let Some(annealed) = site.attr("annealedBases")
                && annealed.chars().count() < min_match_length
            {
                continue;
            }
            if let Some(tm) = site.attr("meltingTemperature").and_then(|t| t.trim().parse::<f64>().ok())
                && tm < min_melting_temp
            {
                continue;
            }
            seen.push(ranges.clone());

            let location = match location(&ranges, strand, len, record.topology) {
                Ok(l) => l,
                Err(reason) => {
                    record.warnings.push(format!("Skipped a binding site of primer \"{display}\": {reason}"));
                    continue;
                }
            };
            let feature = Feature::new("primer_bind".into(), location, qualifiers.clone());
            match primer_from_feature(&feature, len) {
                Some(p) => record.primers.push(p),
                None => record.features.push(feature),
            }
        }
    }
}

// --------------------------------------------------------------- Locations

/// SnapGene writes `start-end`, 1-based and inclusive; `start > end` wraps
/// past the origin. Returns 0-based `start..end` ranges in top-strand order.
/// Primer binding sites are written one base short at the start, hence
/// `is_primer` (as in Biopython).
fn parse_range(spec: &str, len: usize, is_primer: bool) -> Result<Vec<(usize, usize)>, String> {
    let bad = || format!("cannot read the location `{spec}`");
    let (a, b) = spec.trim().split_once('-').ok_or_else(bad)?;
    let a: usize = a.trim().parse().map_err(|_| bad())?;
    let b: usize = b.trim().parse().map_err(|_| bad())?;
    // Account for 1-based coordinates; primers are shifted back by one.
    let (start, end) = if is_primer { (a, b + 1) } else { (a.checked_sub(1).ok_or_else(bad)?, b) };
    let ranges = if start >= end { vec![(start, len), (0, end)] } else { vec![(start, end)] };
    if ranges.iter().any(|&(s, e)| e > len || s > len) {
        return Err(format!("`{spec}` runs past the end of the {len} bp sequence"));
    }
    Ok(ranges.into_iter().filter(|(s, e)| s < e).collect())
}

/// Builds the location through the same parser GenBank files use, so spans,
/// strand and wrapping follow one set of rules.
fn location(ranges: &[(usize, usize)], strand: Strand, len: usize, topology: Topology) -> Result<crate::model::Location, String> {
    let parts: Vec<String> = ranges
        .iter()
        .map(|&(s, e)| if e - s == 1 { format!("{e}") } else { format!("{}..{e}", s + 1) })
        .collect();
    let mut raw = if parts.len() == 1 { parts[0].clone() } else { format!("join({})", parts.join(",")) };
    if strand == Strand::Reverse {
        raw = format!("complement({raw})");
    }
    parse_location(&raw, len, topology).map_err(|e| e.to_string())
}

// ------------------------------------------------------------- Qualifiers

/// Qualifiers in insertion order, where setting a name again replaces its
/// values in place (as a Python dict does).
#[derive(Default)]
struct Quals(Vec<(String, Vec<String>)>);

impl Quals {
    fn set(&mut self, key: &str, values: Vec<String>) {
        match self.0.iter_mut().find(|(k, _)| k == key) {
            Some(slot) => slot.1 = values,
            None => self.0.push((key.to_string(), values)),
        }
    }

    fn get(&self, key: &str) -> Option<&Vec<String>> {
        self.0.iter().find(|(k, _)| k == key).map(|(_, v)| v)
    }

    fn flatten(self) -> Vec<Qualifier> {
        self.0
            .into_iter()
            .flat_map(|(key, values)| values.into_iter().map(move |v| Qualifier { key: key.clone(), value: Some(v) }))
            .collect()
    }
}

fn collapse_line_breaks(value: &str) -> String {
    value.replace("\r\n", " ").replace(['\r', '\n'], " ").trim().to_string()
}

/// Removes HTML tags, which SnapGene puts in some values (`<b>`, `<i>`…).
fn strip_tags(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(open) = rest.find('<') {
        match rest[open + 1..].find('>') {
            // `<[^>]+>`: at least one character between the brackets.
            Some(close) if close > 0 => {
                out.push_str(&rest[..open]);
                rest = &rest[open + 1 + close + 1..];
            }
            _ => {
                out.push_str(&rest[..=open]);
                rest = &rest[open + 1..];
            }
        }
    }
    out.push_str(rest);
    out
}

// --------------------------------------------------------------------- XML

/// Just enough of a DOM for SnapGene's small XML packets.
#[derive(Debug, Default)]
struct Element {
    name: String,
    attrs: Vec<(String, String)>,
    children: Vec<Element>,
    /// The element's own text (not its children's), entities resolved.
    text: String,
}

impl Element {
    /// An attribute's value with HTML tags removed.
    fn attr(&self, name: &str) -> Option<String> {
        self.attrs.iter().find(|(k, _)| k == name).map(|(_, v)| strip_tags(v))
    }

    /// Every element below this one named `name`, in document order (as
    /// `getElementsByTagName` does).
    fn descendants(&self, name: &str) -> Vec<&Element> {
        fn walk<'a>(el: &'a Element, name: &str, out: &mut Vec<&'a Element>) {
            for child in &el.children {
                if child.name == name {
                    out.push(child);
                }
                walk(child, name, out);
            }
        }
        let mut out = Vec::new();
        walk(self, name, &mut out);
        out
    }
}

/// The text of the first element named `name`, tags removed.
fn child_value(el: &Element, name: &str) -> Option<String> {
    el.descendants(name).first().map(|c| strip_tags(&c.text)).filter(|t| !t.is_empty())
}

fn parse_xml(data: &[u8], packet: &'static str) -> Result<Element, SnapGeneError> {
    let fail = |reason: String| SnapGeneError::Xml { packet, reason };
    let text = String::from_utf8_lossy(data);
    let mut reader = Reader::from_str(&text);
    // A document element under an invisible root.
    let mut stack = vec![Element::default()];

    let element = |e: &quick_xml::events::BytesStart| -> Result<Element, SnapGeneError> {
        let mut attrs = Vec::new();
        for a in e.attributes() {
            let a = a.map_err(|err| fail(err.to_string()))?;
            let value = a.normalized_value(XmlVersion::Implicit1_0).map_err(|err| fail(err.to_string()))?;
            attrs.push((a.key.as_ref().to_string(), value.into_owned()));
        }
        Ok(Element { name: e.name().as_ref().to_string(), attrs, ..Default::default() })
    };

    loop {
        let event = reader.read_event().map_err(|err| fail(err.to_string()))?;
        match event {
            Event::Start(e) => stack.push(element(&e)?),
            Event::Empty(e) => {
                let el = element(&e)?;
                stack.last_mut().expect("root").children.push(el);
            }
            Event::End(_) => {
                if stack.len() < 2 {
                    return Err(fail("unbalanced closing tag".into()));
                }
                let el = stack.pop().expect("checked");
                stack.last_mut().expect("root").children.push(el);
            }
            Event::Text(t) => stack.last_mut().expect("root").text.push_str(&t.xml10_content()),
            Event::CData(c) => {
                stack.last_mut().expect("root").text.push_str(&c.into_inner())
            }
            Event::GeneralRef(r) => {
                let resolved = match r.resolve_char_ref().map_err(|err| fail(err.to_string()))? {
                    Some(ch) => ch.to_string(),
                    None => match r.xml10_content().as_ref() {
                        "amp" => "&".into(),
                        "lt" => "<".into(),
                        "gt" => ">".into(),
                        "quot" => "\"".into(),
                        "apos" => "'".into(),
                        other => format!("&{other};"),
                    },
                };
                stack.last_mut().expect("root").text.push_str(&resolved);
            }
            Event::Eof => break,
            _ => {}
        }
    }
    if stack.len() != 1 {
        return Err(fail("unclosed element".into()));
    }
    Ok(stack.pop().expect("root"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn packet(kind: u8, data: &[u8]) -> Vec<u8> {
        let mut out = vec![kind];
        out.extend((data.len() as u32).to_be_bytes());
        out.extend(data);
        out
    }

    fn file(circular: bool, seq: &str, rest: &[(u8, &str)]) -> Vec<u8> {
        let mut cookie = b"SnapGene".to_vec();
        cookie.extend([0, 1, 0, 15, 0, 19]);
        let mut out = packet(COOKIE, &cookie);
        let mut dna = vec![u8::from(circular)];
        dna.extend(seq.as_bytes());
        out.extend(packet(DNA, &dna));
        for (kind, xml) in rest {
            out.extend(packet(*kind, xml.as_bytes()));
        }
        out
    }

    fn spans(f: &Feature) -> Vec<(usize, usize, Strand)> {
        f.location.spans.iter().map(|s| (s.start, s.end, s.strand)).collect()
    }

    #[test]
    fn reads_a_real_snapgene_file_as_biopython_does() {
        let bytes = std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/../../sample/pcr_product-attP1_1-attP2_1.dna")).unwrap();
        assert!(is_snapgene(&bytes));
        let rec = parse_snapgene(&bytes, "pcr_product").unwrap();
        assert_eq!(rec.name, "pcr_product");
        assert_eq!(rec.len(), 2304);
        assert_eq!(rec.topology, Topology::Linear);
        assert!(rec.warnings.is_empty(), "{:?}", rec.warnings);

        let cds = rec.features.iter().find(|f| f.kind == "CDS").unwrap();
        assert_eq!(cds.label, "ase1");
        assert_eq!(spans(cds), [(31, 455, Strand::Forward), (502, 2274, Strand::Forward)]);
        let ncrna = rec.features.iter().find(|f| f.kind == "ncRNA").unwrap();
        assert_eq!(spans(ncrna), [(31, 830, Strand::Reverse)]);
        assert_eq!(rec.features.len(), 6);

        // A primer written as `0-62` starts at the first base.
        let fwd = rec.primers.iter().find(|p| p.name == "attB Fragment.FOR").unwrap();
        assert_eq!((fwd.start, fwd.end, fwd.strand), (0, 63, Strand::Forward));
        assert!(fwd.sequence.starts_with("GGGGACAAGTTTGTACAAAAAAGCAGGCT"));
        let rev = rec.primers.iter().find(|p| p.name == "attB Fragment.REV").unwrap();
        assert_eq!((rev.start, rev.end, rev.strand), (2246, 2304, Strand::Reverse));
        assert_eq!(rec.primers.len(), 2);
    }

    #[test]
    fn features_segments_qualifiers_and_notes() {
        let seq = "ACGTTGCA".repeat(10); // 80 bp
        let features = r#"<?xml version="1.0"?><Features nextValidID="3">
          <Feature name="wrap" type="CDS" directionality="1">
            <Segment range="75-6"/>
            <Q name="note"><V text="&lt;html&gt;&lt;b&gt;bold&lt;/b&gt; text&lt;/html&gt;"/></Q>
            <Q name="codon_start"><V int="1"/></Q>
          </Feature>
          <Feature name="rev" type="gene" directionality="2">
            <Segment range="10-20" name="first"/>
            <Segment range="21-29" type="gap"/>
            <Segment range="30-40" name="second"/>
            <Q name="label"><V text="Other"/></Q>
            <Q name="note"><V text="line one&#10;line two"/><V predef="two"/></Q>
          </Feature>
          <Feature><Segment range="5-5"/></Feature>
        </Features>"#;
        let notes = "<Notes><Type>Synthetic</Type><AccessionNumber>AB123</AccessionNumber><Comments>A &amp; B plasmid</Comments></Notes>";
        let rec = parse_snapgene(&file(true, &seq, &[(NOTES, notes), (FEATURES, features)]), "x").unwrap();
        assert_eq!(rec.topology, Topology::Circular);
        assert_eq!(rec.accession.as_deref(), Some("AB123"));
        assert_eq!(rec.definition.as_deref(), Some("A & B plasmid"));

        let wrap = &rec.features[0];
        assert_eq!(spans(wrap), [(74, 80, Strand::Forward), (0, 6, Strand::Forward)]);
        assert_eq!(wrap.qualifier("note"), Some("bold text"));
        assert_eq!(wrap.qualifier("codon_start"), Some("1"));
        assert_eq!(wrap.label, "wrap");

        // Gaps are skipped, segments read 5'→3', parts numbered from the 5' end.
        let rev = &rec.features[1];
        assert_eq!(spans(rev), [(29, 40, Strand::Reverse), (9, 20, Strand::Reverse)]);
        assert_eq!(rev.qualifier("parts"), Some("1:second;2:first"));
        assert_eq!(rev.label, "Other");
        assert_eq!(rev.qualifier("name"), Some("rev"));
        let notes: Vec<_> = rev.qualifiers.iter().filter(|q| q.key == "note").map(|q| q.value.as_deref()).collect();
        assert_eq!(notes, [Some("line one line two"), Some("two")]);

        let bare = &rec.features[2];
        assert_eq!(bare.kind, "misc_feature");
        assert_eq!(spans(bare), [(4, 5, Strand::Forward)]);
    }

    #[test]
    fn primers_with_tails_and_hybridization_filter() {
        let seq = "ACGTTGCA".repeat(10);
        // SnapGene's primer coordinates are one short at the start: `9-28` is 10..29.
        let primers = r#"<Primers>
          <HybridizationParams minContinuousMatchLen="10" minMeltingTemperature="40"/>
          <Primer name="fwd" sequence="gaattcTTGCAACGTTGCAACGTT">
            <BindingSite location="9-28" boundStrand="0" annealedBases="TTGCAACGTTGCAACGTT" meltingTemperature="55"/>
            <BindingSite location="9-28" boundStrand="0" simplified="1" annealedBases="TTGCAACGTTGCAACGTT" meltingTemperature="55"/>
            <BindingSite location="49-56" boundStrand="0" annealedBases="ACGTTGCA" meltingTemperature="55"/>
            <BindingSite location="49-68" boundStrand="0" annealedBases="TTGCAACGTTGCAACGTT" meltingTemperature="30"/>
          </Primer>
          <Primer name="rev">
            <BindingSite location="77-4" boundStrand="1"/>
          </Primer>
        </Primers>"#;
        let rec = parse_snapgene(&file(true, &seq, &[(PRIMERS, primers)]), "x").unwrap();
        assert_eq!(rec.primers.len(), 1, "short, weak and duplicate sites are dropped");
        let fwd = &rec.primers[0];
        assert_eq!((fwd.start, fwd.end, fwd.strand), (9, 29, Strand::Forward));
        assert_eq!(fwd.sequence, "GAATTCTTGCAACGTTGCAACGTT");
        assert_eq!(fwd.tail_len(), 4);

        // No sequence: a binding site only, kept as a feature, wrapping the origin.
        let site = &rec.features[0];
        assert_eq!(site.kind, "primer_bind");
        assert_eq!(site.label, "rev");
        assert_eq!(spans(site), [(0, 5, Strand::Reverse), (77, 80, Strand::Reverse)]);
    }

    #[test]
    fn bad_input() {
        assert!(matches!(parse_snapgene(b"LOCUS x", "x"), Err(SnapGeneError::Truncated | SnapGeneError::NotSnapGene)));
        let mut cut = file(false, "ACGT", &[]);
        cut.truncate(cut.len() - 2);
        assert!(matches!(parse_snapgene(&cut, "x"), Err(SnapGeneError::Truncated)));
        let only_cookie = &file(false, "ACGT", &[])[..19];
        assert!(matches!(parse_snapgene(only_cookie, "x"), Err(SnapGeneError::NoDna)));
        let mut twice = file(false, "ACGT", &[]);
        twice.extend(packet(DNA, b"\x00ACGT"));
        assert!(matches!(parse_snapgene(&twice, "x"), Err(SnapGeneError::MultipleDna)));

        // A feature past the end is skipped, not fatal.
        let features = r#"<Features><Feature name="far" type="CDS"><Segment range="2-99"/></Feature></Features>"#;
        let rec = parse_snapgene(&file(false, "ACGTACGT", &[(FEATURES, features)]), "x").unwrap();
        assert!(rec.features.is_empty());
        assert_eq!(rec.warnings.len(), 1);
        assert!(rec.warnings[0].contains("far"));
    }
}
