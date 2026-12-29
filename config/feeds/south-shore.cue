package feeds

feeds: "south-shore": {
	"agency":                "south-shore"
	"url":                   "https://www.mysouthshoreline.com/google/google_transit.zip"
	"name":                  "South Shore Line"
	"mode":                  "RAIL"
	"region":                "chicago"
	"defaultCity":           "Chicago, IL"
	"tzOffsetMin":           -360
	"codePrefix":            "SS"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://www.mysouthshoreline.com/"
	"license": {
		"name": "NICTD South Shore Line GTFS Schedule Feed"
		"url":  "https://www.mysouthshoreline.com/about-us/"
	}
	"attributionText":    "South Shore Line commuter rail schedules provided by the Northern Indiana Commuter Transportation District (NICTD)."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by NICTD or South Shore Line. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "South Shore Line (mysouthshoreline.com)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "South Shore Line commuter rail between Chicago Millennium Station, Northwest Indiana, Michigan City, and South Bend Airport."
		"excludedSummary":  "Rail-only agency feed; connecting Chicago and Northwest Indiana local buses are excluded."
		"excludesLocalBus": true
	}
	"stopCities": {
		"s14": "Portage, IN"
	}
}
