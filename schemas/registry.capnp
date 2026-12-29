@0xaacb4a44665af96d;

enum EntityKind {
  metro @0;
  agency @1;
  line @2;
  station @3;
  location @4;
}

enum AliasNamespace {
  legacySlug @0;
  unlocodeStation @1;
  unlocode @2;
  gtfsStop @3;
  gtfsFeed @4;
  gtfsLine @5;
  operatorCode @6;
  nameSlug @7;
  displayName @8;
  wofId @9;
}

struct RegistryAlias {
  namespace @0 :AliasNamespace;
  value @1 :Text;
}

struct RegistryEntry {
  id @0 :Data;
  kind @1 :EntityKind;
  name @2 :Text;
  region @3 :Text;
  hasCoords @4 :Bool;
  lat @5 :Float64;
  lon @6 :Float64;
  aliases @7 :List(RegistryAlias);
  mergedInto @8 :Data;
}

struct EntityRegistry {
  schemaVersion @0 :UInt16;
  entries @1 :List(RegistryEntry);
}
