//! Safe reads of Cap'n Proto text fields.

/// Returns a text field's contents, or `None` if the field can't be read (for example, from
/// malformed shard bytes) or isn't valid UTF-8, so a bad shard cannot panic a Worker isolate.
pub fn text_or_none<'a>(field: capnp::Result<capnp::text::Reader<'a>>) -> Option<&'a str> {
    field.ok()?.to_str().ok()
}

/// Returns a text field's contents, or `""` if it can't be read. Meant for fields that
/// `LoadedShard::from_bytes` already validated, so the fallback cannot trigger.
pub fn text_or_empty<'a>(field: capnp::Result<capnp::text::Reader<'a>>) -> &'a str {
    text_or_none(field).unwrap_or("")
}

#[cfg(test)]
mod tests {
    use super::{text_or_empty, text_or_none};

    #[test]
    fn returns_valid_text() {
        assert_eq!(text_or_none(Ok("bart".into())), Some("bart"));
    }

    #[test]
    fn returns_none_for_invalid_utf8_or_read_errors() {
        let invalid: &[u8] = &[0xff, 0xfe];
        assert_eq!(text_or_none(Ok(invalid.into())), None);
        assert_eq!(
            text_or_none(Err(capnp::Error::failed("bad".to_string()))),
            None
        );
    }

    #[test]
    fn text_or_empty_falls_back_to_empty() {
        assert_eq!(text_or_empty(Ok("bart".into())), "bart");
        assert_eq!(
            text_or_empty(Err(capnp::Error::failed("bad".to_string()))),
            ""
        );
    }
}
