package feeds

feeds: "south-shore": {
	"id":                    "south-shore"
	"file":                  "south-shore.zip"
	"url":                   "https://www.mysouthshoreline.com/google/google_transit.zip"
	"name":                  "South Shore Line"
	"mode":                  "RAIL"
	"region":                "chicago"
	"defaultCity":           "Chicago, IL"
	"defaultLocode":         "USCHI"
	"tzOffsetMin":           -360
	"codePrefix":            "SS"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "Northern Indiana Commuter Transportation District (NICTD / South Shore Line)"
	"websiteUrl":            "https://www.mysouthshoreline.com/"
	"agencyUrl":             "https://www.mysouthshoreline.com/"
	"termsUrl":              "https://www.mysouthshoreline.com/about-us/"
	"licenseName":           "NICTD South Shore Line GTFS Schedule Feed"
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
		"s8":  "Hammond, IN"
		"s9":  "East Chicago, IN"
		"s10": "Gary, IN"
		"s11": "Gary, IN"
		"s12": "Gary, IN"
		"s13": "Portage, IN"
		"s14": "Portage, IN"
		"s15": "Beverly Shores, IN"
		"s16": "Michigan City, IN"
		"s17": "Michigan City, IN"
		"s18": "Hudson Lake, IN"
		"s19": "South Bend, IN"
		"s20": "Hammond, IN"
		"s21": "Munster, IN"
		"s22": "Munster, IN"
	}
}
