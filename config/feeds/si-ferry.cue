package feeds

feeds: "si-ferry": {
	"id":                    "si-ferry"
	"file":                  "si-ferry.zip"
	"url":                   "https://www.nyc.gov/html/dot/downloads/misc/siferry-gtfs.zip"
	"name":                  "Staten Island Ferry"
	"mode":                  "FERRY"
	"region":                "nyc"
	"defaultCity":           "New York, NY"
	"defaultLocode":         "USNYC"
	"tzOffsetMin":           -300
	"codePrefix":            "SF"
	"railOnly":              true
	"mergeTransfers":        false
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "New York City Department of Transportation (NYC DOT)"
	"websiteUrl":            "https://www.nyc.gov/html/dot/html/ferrybus/staten-island-ferry.shtml"
	"agencyUrl":             "https://www.nyc.gov/html/dot/html/ferrybus/staten-island-ferry.shtml"
	"termsUrl":              "https://www.nyc.gov/html/dot/html/about/datafeeds.shtml"
	"licenseName":           "NYC DOT Open Data Feed Terms"
	"license": {
		"name": "NYC DOT Open Data Feed Terms"
		"url":  "https://www.nyc.gov/html/dot/html/about/datafeeds.shtml"
	}
	"attributionText":    "Staten Island Ferry schedule data provided by the New York City Department of Transportation."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by the New York City Department of Transportation. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "NYC DOT"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Staten Island Ferry 24/7 passenger route between Whitehall Terminal and St. George Terminal."
		"excludedSummary":  "Ferry-only feed; Staten Island and Manhattan local MTA buses are excluded."
		"excludesLocalBus": true
	}
	"stopCities": {
		"stgeorge":  "Staten Island, NY"
		"whitehall": "New York, NY"
	}
}
