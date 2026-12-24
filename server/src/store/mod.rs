pub mod accounts;
pub mod connections;
pub mod offline;
pub mod signaling;
pub mod transfers;

/// Generates a prefixed random identifier, e.g. `usr_9f2c...`.
pub fn new_id(prefix: &str) -> String {
    let bytes: [u8; 16] = rand::random();
    let mut id = String::with_capacity(prefix.len() + 33);
    id.push_str(prefix);
    id.push('_');
    for b in bytes {
        id.push_str(&format!("{b:02x}"));
    }
    id
}
