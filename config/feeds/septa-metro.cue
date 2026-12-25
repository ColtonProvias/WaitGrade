package feeds

feeds: "septa-metro": {
	"id":                    "septa-metro"
	"file":                  "septa-metro.zip"
	"url":                   "https://www3.septa.org/developer/google_bus.zip"
	"name":                  "SEPTA Metro"
	"mode":                  "METRO"
	"region":                "philadelphia"
	"defaultCity":           "Philadelphia, PA"
	"defaultLocode":         "USPHL"
	"tzOffsetMin":           -300
	"codePrefix":            "SM"
	"railOnly":              true
	"frequentBuses": {
		"enabled": true
	}
	"mergeDirectionalStops": true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "Southeastern Pennsylvania Transportation Authority (SEPTA)"
	"operatorGroup":         "SEPTA"
	"websiteUrl":            "https://www.septa.org/"
	"agencyUrl":             "https://www3.septa.org/developer/"
	"termsUrl":              "https://www.septa.org/terms-of-use/"
	"licenseName":           "SEPTA GTFS Open Data Terms"
	"attributionText":       "SEPTA Metro (MFL, BSL, NHSL, and Trolley lines) GTFS schedule data provided by SEPTA."
	"requiredDisclaimer":    "WaitGrade is not affiliated with or endorsed by SEPTA. Schedule data is provided 'as is' without warranty."
	"hostProvider":          "SEPTA Developer Portal (www3.septa.org)"
	"publicCommentUrl":      "https://www.septa.org/about/septa-board/"
	"publicCommentLabel":    "SEPTA Board Public Comment"
	"riderAdvocacyUrl":      "https://www.transitforwardphilly.org/"
	"riderAdvocacyLabel":    "Transit Forward Philadelphia"
	"feedKind":              "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "SEPTA Metro rapid transit (L Market–Frankford, B Broad Street, M Norristown High Speed), trolley/light rail routes (T, D, G), and frequent bus/trackless trolley routes (45+ weekday trips/direction or ≤15 min daytime headways)."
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
		"31038": "Norristown, PA"
	}
}
