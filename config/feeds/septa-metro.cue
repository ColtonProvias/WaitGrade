package feeds

feeds: "septa-metro": {
	"agency":      "septa"
	"url":         "https://www3.septa.org/developer/google_bus.zip"
	"name":        "SEPTA Metro"
	"mode":        "METRO"
	"region":      "philadelphia"
	"defaultCity": "Philadelphia, PA"
	"tzOffsetMin": -300
	"codePrefix":  "SM"
	"railOnly":    true
	"frequentBuses": {
		"enabled":                   true
		"minWeekdayTripsPerDir":     24
		"maxDaytimeHeadwayMin":      30
		"daytimeStartMin":           420
		"daytimeEndMin":             1140
		"oppositeSidePairMaxMeters": 75
	}
	"mergeDirectionalStops": true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://www.septa.org/"
	"license": {
		"name": "SEPTA GTFS Open Data Terms"
		"url":  "https://www.septa.org/terms-of-use/"
	}
	"attributionText":    "SEPTA Metro (MFL, BSL, NHSL, and Trolley lines) GTFS schedule data provided by SEPTA."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by SEPTA. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "SEPTA Developer Portal (www3.septa.org)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "SEPTA Metro rapid transit (L Market–Frankford, B Broad Street, M Norristown High Speed), trolley/light rail routes (T, D, G), and frequent bus/trackless trolley routes (24+ weekday trips per direction or ≤ 30 min daytime headways)."
		"excludedSummary":  "Infrequent local, peak-only express, and low-frequency trackless trolley bus routes."
		"excludesLocalBus": false
	}
	"stopMerges": [
		{
			"target": "32144"
			"aliases": [
				"32172",
				"2457",
				"21531",
			]
			"name": "8th-Market Station"
		},
		{
			"target": "283"
			"aliases": [
				"32174",
				"2455",
			]
			"name": "13th St Station"
		},
		{
			"target": "31038"
			"aliases": [
				"32185",
			]
			"name": "Norristown Transit Center"
		},
		{
			"target": "32140"
			"aliases": [
				"1282",
			]
			"name": "Walnut-Locust"
		},
		{
			"target": "32139"
			"aliases": [
				"1283",
			]
			"name": "Lombard-South"
		},
	]
	"stopCities": {
		"31034": "Upper Darby, PA"
	}
}
