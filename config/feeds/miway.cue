package feeds

feeds: "miway": {
	"agency":      "miway"
	"url":         "https://www.miapp.ca/GTFS/google_transit.zip"
	"name":        "MiWay"
	"mode":        "BUS"
	"region":      "toronto"
	"defaultCity": "Mississauga, ON"
	"tzOffsetMin": -300
	"codePrefix":  "MW"
	"railOnly":    true
	"frequentBuses": {
		"enabled":                   true
		"maxDaytimeHeadwayMin":      30
		"minWeekdayTripsPerDir":     24
		"daytimeStartMin":           420
		"daytimeEndMin":             1140
		"oppositeSidePairMaxMeters": 75
	}
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://www.miway.ca/"
	"license": {
		"name": "City of Mississauga Open Data Terms of Use"
		"url":  "https://www.mississauga.ca/our-organization/data-and-maps/open-data-catalogue/"
	}
	"attributionText":    "Schedule data provided by MiWay (City of Mississauga Open Data)."
	"requiredDisclaimer": "WaitGrade is an independent site and is not affiliated with or endorsed by MiWay or the City of Mississauga. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "MiWay (miapp.ca)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Frequent MiWay bus routes across Mississauga, including Transitway and express corridors (at least 24 weekday trips per direction or daytime headways of 30 min or better)."
		"excludedSummary":  "Infrequent local, school, and peak-only routes."
		"excludesLocalBus": false
	}
}
