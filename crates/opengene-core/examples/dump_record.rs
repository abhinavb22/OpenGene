/// Prints a sequence file as the JSON the interface receives, for tooling.
fn main() {
    let path = std::env::args().nth(1).expect("usage: dump_record <file>");
    let records = opengene_core::read_path(&path).expect("could not read the file");
    println!("{}", serde_json::to_string(&records[0]).unwrap());
}
