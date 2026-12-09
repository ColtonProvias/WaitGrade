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
	"locationHint":          "Bay Area, CA · Golden Gate Ferry"
	"agencyName":            "Golden Gate Bridge, Highway and Transportation District (Golden Gate Ferry)"
	"agencyUrl":             "https://www.goldengate.org/ferry/"
	"termsUrl":              "https://www.goldengate.org/terms-of-use/"
	"licenseName":           "Golden Gate Transit Open Data"
	"attributionText":       "Golden Gate Ferry schedule data provided by the Golden Gate Bridge, Highway and Transportation District."
	"requiredDisclaimer":    "WaitGrade is not affiliated with or endorsed by the Golden Gate Bridge District. Schedules are provided 'as is' without warranty."
	"hostProvider":          "Golden Gate Transit"
	"feedKind":              "gtfs-static-regular"
	"stopCities": {
		"AIFT": "Tiburon, CA"
		"LFT":  "Larkspur, CA"
		"SFFT": "San Francisco, CA"
		"SFT":  "Sausalito, CA"
		"TFT":  "Tiburon, CA"
	}
}
