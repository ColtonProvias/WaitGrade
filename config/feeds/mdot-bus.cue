package feeds

feeds: "mdot-bus": {
	"agency":                "mdot-mta"
	"url":                   "https://feeds.mta.maryland.gov/gtfs/local-bus"
	"redistributionPolicy":  "derived_only"
	"name":                  "MDOT MTA Bus"
	"mode":                  "BUS"
	"region":                "dc-baltimore"
	"defaultCity":           "Baltimore, MD"
	"tzOffsetMin":           -300
	"codePrefix":            "MD"
	"railOnly":              false
	"frequentBuses": {
		"enabled":                   true
		"minWeekdayTripsPerDir":     24
		"maxDaytimeHeadwayMin":      30
		"daytimeStartMin":           420
		"daytimeEndMin":             1140
		"oppositeSidePairMaxMeters": 75
	}
	"brtRouteIds": [
		"11734",
		"11735",
		"11736",
		"11737",
		"11738",
		"11739",
		"11740",
		"11741",
		"11742",
		"11743",
		"11744",
		"11745",
	]
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://www.mta.maryland.gov/schedule?type=local-bus"
	"license": {
		"name": "MDOT MTA Open Transit Data"
		"url":  "https://www.mta.maryland.gov/developer-data"
	}
	"attributionText":    "CityLink and LocalLink bus schedule data provided by Maryland Transit Administration (MDOT MTA)."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by MDOT MTA. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "MDOT MTA (feeds.mta.maryland.gov)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All 12 Baltimore CityLink routes and frequent LocalLink bus routes (24+ weekday trips per direction or ≤ 30 min daytime headways)."
		"excludedSummary":  "Lower-frequency LocalLink and Express BusLink routes."
		"excludesLocalBus": false
	}
}
