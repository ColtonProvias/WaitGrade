package feeds

feeds: "mbta": {
	"id":            "mbta"
	"file":          "mbta.zip"
	"url":           "https://cdn.mbta.com/MBTA_GTFS.zip"
	"name":          "MBTA"
	"mode":          "METRO"
	"region":        "boston"
	"defaultCity":   "Boston, MA"
	"defaultLocode": "USBOS"
	"tzOffsetMin":   -300
	"codePrefix":    "MB"
	"railOnly":      true
	"frequentBuses": {
		"enabled": true
	}
	"brtRouteIds": [
		"741",
		"742",
		"743",
		"746",
		"749",
		"751",
	]
	"brtRouteShortNames": [
		"SL1",
		"SL2",
		"SL3",
		"SLW",
		"SL4",
		"SL5",
	]
	"mergeTransfers":        false
	"mergeDirectionalStops": true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "Massachusetts Bay Transportation Authority (MBTA)"
	"websiteUrl":            "https://www.mbta.com/"
	"agencyUrl":             "https://www.mbta.com/developers/gtfs"
	"termsUrl":              "https://www.mbta.com/developers/gtfs"
	"licenseName":           "MassDOT Developers License Agreement"
	"license": {
		"name": "MassDOT Developers License Agreement"
		"url":  "https://www.mbta.com/developers/gtfs"
	}
	"attributionText":    "Schedule data provided by the Massachusetts Bay Transportation Authority (MBTA)."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by the MBTA or MassDOT. Data is provided 'as is' without warranty."
	"hostProvider":       "MBTA CDN (cdn.mbta.com)"
	"publicCommentUrl":   "https://www.mbta.com/leadership/mbta-board-directors"
	"publicCommentLabel": "MBTA Board of Directors Public Comment"
	"riderAdvocacyUrl":   "https://transitmatters.org/"
	"riderAdvocacyLabel": "TransitMatters"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "MBTA Subway (Red, Orange, Blue), Green Line & Mattapan light rail, all Commuter Rail lines, Silver Line BRT (SL1–SL5, SLW), MBTA Ferries, and frequent bus routes (45+ weekday trips/direction or ≤15 min daytime headways)."
		"excludedSummary":  "Infrequent local, peak-only express, and limited-service Crosstown bus routes."
		"excludesLocalBus": false
	}
	"stopMerges": [
		{
			"target": "Boat-Long"
			"aliases": [
				"Boat-Long-North-5B",
				"Boat-Long-North-5C",
			]
			"name": "Long Wharf (North)"
		},
	]
	"stopCities": {
		"Boat-Hingham":   "Hingham, MA"
		"place-NEC-1851": "Providence, RI"
		"place-WML-0442": "Worcester, MA"
		"place-cntsq":    "Cambridge, MA"
		"place-davis":    "Somerville, MA"
		"place-harsq":    "Cambridge, MA"
		"place-knncl":    "Cambridge, MA"
		"place-portr":    "Cambridge, MA"
	}
}
