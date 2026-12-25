use serde::de::{self, SeqAccess, Visitor};
use serde::ser::SerializeTuple;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::fmt;

#[derive(Copy, Clone, Debug, PartialEq)]
pub struct CompactTripTuple {
    pub route_idx: u32,
    pub pattern_idx: u32,
    pub dep_off_idx: u32,
    pub t0: f64,
    pub arr_off_idx: Option<u32>,
}

impl Serialize for CompactTripTuple {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let len = if self.arr_off_idx.is_some() { 5 } else { 4 };
        let mut tup = serializer.serialize_tuple(len)?;
        tup.serialize_element(&self.route_idx)?;
        tup.serialize_element(&self.pattern_idx)?;
        tup.serialize_element(&self.dep_off_idx)?;
        tup.serialize_element(&self.t0)?;
        if let Some(arr) = self.arr_off_idx {
            tup.serialize_element(&arr)?;
        }
        tup.end()
    }
}

struct CompactTripTupleVisitor;

impl<'de> Visitor<'de> for CompactTripTupleVisitor {
    type Value = CompactTripTuple;

    fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("a 4- or 5-element compact trip tuple")
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
        let route_idx: u32 = seq
            .next_element()?
            .ok_or_else(|| de::Error::invalid_length(0, &self))?;
        let pattern_idx: u32 = seq
            .next_element()?
            .ok_or_else(|| de::Error::invalid_length(1, &self))?;
        let dep_off_idx: u32 = seq
            .next_element()?
            .ok_or_else(|| de::Error::invalid_length(2, &self))?;
        let t0: f64 = seq
            .next_element()?
            .ok_or_else(|| de::Error::invalid_length(3, &self))?;
        let arr_off_idx: Option<u32> = seq.next_element()?;
        if seq.next_element::<de::IgnoredAny>()?.is_some() {
            return Err(de::Error::invalid_length(6, &self));
        }
        Ok(CompactTripTuple {
            route_idx,
            pattern_idx,
            dep_off_idx,
            t0,
            arr_off_idx,
        })
    }
}

impl<'de> Deserialize<'de> for CompactTripTuple {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        deserializer.deserialize_seq(CompactTripTupleVisitor)
    }
}
