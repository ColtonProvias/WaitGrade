//! Safe reads of Cap'n Proto text fields.

/// Returns a text field's contents, or `None` if the field can't be read (for example, from
/// malformed shard bytes) or isn't valid UTF-8, so a bad shard cannot panic a Worker isolate.
pub fn text_or_none<'a>(field: capnp::Result<capnp::text::Reader<'a>>) -> Option<&'a str> {
    field.ok()?.to_str().ok()
}

#[cfg(test)]
mod tests {
    use super::text_or_none;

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
}
