package feeds

feeds: "gg-ferry": {
	"id":                    "gg-ferry"
	"file":                  "gg-ferry.zip"
	"url":                   "https://realtime.goldengate.org/gtfsstatic/GTFSTransitData.zip"
	"name":                  "Golden Gate Ferry"
	"mode":                  "FERRY"
	"region":                "bay-area"
	"defaultCity":           "San Francisco, CA"
	"defaultLocode":         "USSFO"
	"tzOffsetMin":           -480
	"codePrefix":            "GF"
	"railOnly":              true
	"mergeTransfers":        false
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "Golden Gate Bridge, Highway and Transportation District (Golden Gate Ferry)"
	"websiteUrl":            "https://www.goldengate.org/ferry/"
	"agencyUrl":             "https://www.goldengate.org/ferry/"
	"termsUrl":              "https://www.goldengate.org/terms-of-use/"
	"licenseName":           "Golden Gate Transit Open Data"
	"license": {
		"name": "Golden Gate Transit Open Data"
		"url":  "https://www.goldengate.org/terms-of-use/"
	}
	"attributionText":    "Golden Gate Ferry schedule data provided by the Golden Gate Bridge, Highway and Transportation District."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by the Golden Gate Bridge District. Schedules are provided 'as is' without warranty."
	"hostProvider":       "Golden Gate Transit"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Golden Gate Ferry routes (San Francisco–Larkspur, Sausalito, Tiburon, Angel Island)."
		"excludedSummary":  "Golden Gate Transit regional and Marin local bus routes."
		"excludesLocalBus": true
	}
	"stopCities": {
		"AIFT": "Tiburon, CA"
		"LFT":  "Larkspur, CA"
		"SFFT": "San Francisco, CA"
		"SFT":  "Sausalito, CA"
		"TFT":  "Tiburon, CA"
	}
}
