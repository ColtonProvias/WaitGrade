@0xe408a929252a0afe;

enum ModeCode {
  hsr @0;
  rail @1;
  metro @2;
  lrt @3;
  brt @4;
  bus @5;
  ferry @6;
}

struct ServiceDates {
  weekday @0 :Text;
  saturday @1 :Text;
  sunday @2 :Text;
}

struct StopRecord {
  id @0 :Text;
  slug @1 :Text;
  code @2 :Text;
  name @3 :Text;
  latE5 @4 :Int32;
  lonE5 @5 :Int32;
}

struct RouteRecord {
  id @0 :Text;
  shortName @1 :Text;
  longName @2 :Text;
  mode @3 :ModeCode;
  tierSlug @4 :Text;
  tierName @5 :Text;
  tierTagline @6 :Text;
}

struct OffsetTable {
  starts @0 :List(UInt32);
  values :union {
    i16Tenths @1 :List(Int16);
    i32Tenths @2 :List(Int32);
  }
}

struct CompactTrip {
  routeIdx @0 :UInt16;
  patternIdx @1 :UInt16;
  depOffsetIdx @2 :UInt32;
  arrOffsetIdx @3 :UInt32;
  t0Tenths @4 :Int32;
}

struct FeedScheduleShard {
  schemaVersion @0 :UInt16;
  feedId @1 :Text;
  name @2 :Text;
  defaultMode @3 :ModeCode;
  allowTransfers @4 :Bool;
  dates @5 :ServiceDates;
  stops @6 :List(StopRecord);
  routes @7 :List(RouteRecord);
  patternStarts @8 :List(UInt32);
  patternStops @9 :List(UInt16);
  offsets @10 :OffsetTable;
  weekday @11 :List(CompactTrip);
  saturday @12 :List(CompactTrip);
  sunday @13 :List(CompactTrip);
}
