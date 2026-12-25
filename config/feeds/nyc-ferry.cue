package feeds

feeds: "nyc-ferry": {
	"id":                    "nyc-ferry"
	"file":                  "nyc-ferry.zip"
	"url":                   "https://nycferry.connexionz.net/rtt/public/resource/gtfs.zip"
	"name":                  "NYC Ferry"
	"mode":                  "FERRY"
	"region":                "nyc"
	"defaultCity":           "New York, NY"
	"defaultLocode":         "USNYC"
	"tzOffsetMin":           -300
	"codePrefix":            "NF"
	"railOnly":              true
	"mergeTransfers":        false
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "NYC Ferry (New York City Economic Development Corporation)"
	"websiteUrl":            "https://www.ferry.nyc/"
	"agencyUrl":             "https://www.ferry.nyc/"
	"termsUrl":              "https://www.ferry.nyc/developer-tools/"
	"licenseName":           "NYC Ferry Open GTFS Schedule Data"
	"license": {
		"name": "NYC Ferry Open GTFS Schedule Data"
		"url":  "https://www.ferry.nyc/developer-tools/"
	}
	"attributionText":    "Ferry schedule data provided by NYC Ferry (NYCEDC)."
	"requiredDisclaimer": "WaitGrade is an independent site and is not affiliated with, sponsored by, or endorsed by NYC Ferry or NYCEDC. Schedule data is provided 'as is'."
	"hostProvider":       "NYC Ferry Connexionz"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All NYC Ferry routes (East River, Astoria, South Brooklyn, Rockaway, Soundview, St. George, and seasonal Governors Island)."
		"excludedSummary":  "NYC Ferry Rockaway shuttle buses and connecting MTA local buses."
		"excludesLocalBus": true
	}
	"stopCities": {
		"137": "Staten Island, NY"
	}
}
