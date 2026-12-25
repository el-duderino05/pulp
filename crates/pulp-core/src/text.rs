// SPDX-License-Identifier: MPL-2.0
use unicode_normalization::UnicodeNormalization;

/// Normalises text to LF line endings and Unicode NFC.
pub fn normalize_text(input: &str) -> String {
    nfc(&lf_line_endings(input))
}

pub(crate) fn nfc(input: &str) -> String {
    input.nfc().collect()
}

/// Turns every line ending into LF and changes nothing else.
pub(crate) fn lf_line_endings(input: &str) -> String {
    input.replace("\r\n", "\n").replace('\r', "\n")
}
