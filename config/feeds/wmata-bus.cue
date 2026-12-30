package feeds

feeds: "wmata-bus": {
	"agency":                "wmata-rail"
	"url":                   "https://files.mobilitydatabase.org/mdb-1846/latest.zip"
	"redistributionPolicy":  "derived_only"
	"name":                  "WMATA Metrobus"
	"mode":                  "BUS"
	"region":                "dc-baltimore"
	"defaultCity":           "Washington, DC"
	"tzOffsetMin":           -300
	"codePrefix":            "WB"
	"railOnly":              false
	"frequentBuses": {
		"enabled":                   true
		"minWeekdayTripsPerDir":     24
		"maxDaytimeHeadwayMin":      30
		"daytimeStartMin":           420
		"daytimeEndMin":             1140
		"oppositeSidePairMaxMeters": 75
	}
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://www.wmata.com/"
	"license": {
		"name": "WMATA Developer API License Terms (via Mobility Database)"
		"url":  "https://developer.wmata.com/license"
	}
	"attributionText":    "Metrobus schedule data provided by WMATA via Mobility Database."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by WMATA. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "Mobility Database Mirror (WMATA)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Frequent WMATA Metrobus routes across DC, MD, and VA (24+ weekday trips per direction or ≤ 30 min daytime headways)."
		"excludedSummary":  "Lower-frequency Metrobus routes and suburban county bus systems."
		"excludesLocalBus": false
	}
}
