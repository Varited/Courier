/// Minimum safe RTCDataChannel chunk size (16 KiB).
pub const MIN_CHUNK_SIZE: usize = 16 * 1024;
/// Default RTCDataChannel chunk size (16 KiB).
pub const DEFAULT_CHUNK_SIZE: usize = 16 * 1024;
/// Maximum safe RTCDataChannel chunk size (64 KiB).
pub const MAX_CHUNK_SIZE: usize = 64 * 1024;
/// Size of the big-endian `chunkIndex` binary frame header.
pub const CHUNK_HEADER_BYTES: usize = 4;

/// Clamps any requested chunk size into `[MIN_CHUNK_SIZE, MAX_CHUNK_SIZE]`.
pub fn normalize_chunk_size(requested: usize) -> usize {
    requested.clamp(MIN_CHUNK_SIZE, MAX_CHUNK_SIZE)
}

/// Computes the exact number of chunks required for `total_bytes`.
pub fn chunk_count(total_bytes: u64, chunk_size: usize) -> u64 {
    if total_bytes == 0 {
        return 0;
    }
    let size = normalize_chunk_size(chunk_size) as u64;
    total_bytes.div_ceil(size)
}

/// Encodes a binary chunk frame: `[4-byte uint32 BE chunkIndex][payload]`.
pub fn encode_chunk_frame(chunk_index: u32, payload: &[u8]) -> Vec<u8> {
    let mut frame = Vec::with_capacity(CHUNK_HEADER_BYTES + payload.len());
    frame.extend_from_slice(&chunk_index.to_be_bytes());
    frame.extend_from_slice(payload);
    frame
}

/// Decodes a binary chunk frame into `(chunk_index, payload_slice)`.
pub fn decode_chunk_frame(frame: &[u8]) -> Result<(u32, &[u8]), &'static str> {
    if frame.len() < CHUNK_HEADER_BYTES {
        return Err("chunk frame shorter than 4-byte header");
    }
    let header: [u8; 4] = [frame[0], frame[1], frame[2], frame[3]];
    let index = u32::from_be_bytes(header);
    Ok((index, &frame[CHUNK_HEADER_BYTES..]))
}
