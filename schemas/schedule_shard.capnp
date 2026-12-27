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
  tzOffsetMin @6 :Int16;
  hasTzOffset @7 :Bool;
}

enum DefaultServiceClass {
  auto @0;
  urban @1;
  regional @2;
  intercity @3;
  longDistance @4;
}

struct RouteRecord {
  id @0 :Text;
  shortName @1 :Text;
  longName @2 :Text;
  mode @3 :ModeCode;
  tierSlug @4 :Text;
  tierName @5 :Text;
  tierTagline @6 :Text;
  serviceKey @7 :Text;
  displayShortName @8 :Text;
  displayLongName @9 :Text;
  color @10 :Text;
  textColor @11 :Text;
  sortRank @12 :UInt16;
}

struct OffsetTable {
  starts @0 :List(UInt32);
  values :union {
    i16Tenths @1 :List(Int16);
    i32Tenths @2 :List(Int32);
  }
}

struct CompactTrip {
  routeIdx @0 :UInt32;
  patternIdx @1 :UInt32;
  depOffsetIdx @2 :UInt32;
  arrOffsetIdx @3 :UInt32;
  t0Tenths @4 :Int32;
}

enum TransferClass {
  openTurnUpAndGo @0;
  gatedCrossAgency @1;
  reservedIntercity @2;
}

struct FeedTransferRule {
  fromStopId @0 :Text;
  toStopId @1 :Text;
  transferType @2 :UInt8;
  walkMin @3 :UInt8;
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
  patternStops @9 :List(UInt32);
  offsets @10 :OffsetTable;
  weekday @11 :List(CompactTrip);
  saturday @12 :List(CompactTrip);
  sunday @13 :List(CompactTrip);
  tzOffsetMin @14 :Int16;
  patternStopFlags @15 :List(UInt8);
  isMultiTimezone @16 :Bool;
  defaultServiceClass @17 :DefaultServiceClass;
  calendarEndDate @18 :Text;
  transferClass @19 :TransferClass;
  minGuaranteedConnMin @20 :UInt16;
  transfers @21 :List(FeedTransferRule);
}

enum TransferKind {
  inStation @0;
  sameComplex @1;
  streetWalk @2;
}

struct TransferEdge {
  fromFeedIdx @0 :UInt32;
  fromStopId @1 :Text;
  toFeedIdx @2 :UInt32;
  toStopId @3 :Text;
  walkMin @4 :UInt8;
  kind @5 :TransferKind;
  label @6 :Text;
  transferType @7 :UInt8;
  guaranteed @8 :Bool;
}

struct TransferGraph {
  schemaVersion @0 :UInt16;
  feeds @1 :List(Text);
  edges @2 :List(TransferEdge);
}
