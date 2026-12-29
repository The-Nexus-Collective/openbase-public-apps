//! A dictated recording, which the plugin hands over as a file: spelled out in a command it would be
//! 13 MB of text.

use base64::{Engine, engine::general_purpose::STANDARD};

/// The recording as dictation.rs takes it; empty when it cannot be read, which it refuses.
pub fn read(file: &str) -> String {
    std::fs::read(file).map(|bytes| STANDARD.encode(bytes)).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_recording_that_is_gone_is_an_empty_one() {
        assert_eq!(super::read("/nowhere/dictation-1.wav"), "");
    }
}
