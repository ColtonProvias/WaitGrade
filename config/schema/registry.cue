package schema

#CanonicalEntityId: string & =~"^[0-9a-hjkmnp-tv-z]{26}$"

#EntityKind: "metro" | "agency" | "line" | "station"

#AliasNamespace:
	"legacy_slug" |
		"unlocode_station" |
		"unlocode" |
		"gtfs_stop" |
		"gtfs_feed" |
		"gtfs_line" |
		"operator_code" |
		"name_slug" |
		"display_name"

#EntityAlias: close({
	namespace: #AliasNamespace
	value:     string & !=""
})

#RegistryEntity: close({
	id:      #CanonicalEntityId
	kind:    #EntityKind
	name:    string & !=""
	aliases: [...#EntityAlias]
	region?: #RegionId
	lat?:    number & >=-90 & <=90
	lon?:    number & >=-180 & <=180
})

#MetroRegistryEntry: #RegistryEntity & {
	kind:   "metro"
	region: #RegionId
}

#AgencyRegistryEntry: #RegistryEntity & {
	kind:   "agency"
	region: #RegionId
}

#MetroRegistryList: [...#MetroRegistryEntry]

#AgencyRegistryList: [...#AgencyRegistryEntry]
