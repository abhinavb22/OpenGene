//! OpenGene core: the sequence model, file readers and sequence operations.
//! Nothing here depends on the user interface, so it can also be used from a
//! command-line tool, compiled to WebAssembly, or bound to other languages.

pub mod align;
pub mod align_long;
pub mod io;
pub mod location;
pub mod model;
pub mod ops;

pub use align::{align_read, Alignment, Op, OpKind};
pub use align_long::{align_long_read, place_read, LONG_READ};
pub use io::ab1::{parse_ab1, trace_record, Ab1Error};
pub use io::{read_path, read_str, write_genbank, ReadError};
pub use model::{Channels, Feature, Location, Primer, Qualifier, SeqRecord, Span, Strand, Topology, Trace};
