package feeds

feeds: "sf-bay-ferry": {
	"id":                    "sf-bay-ferry"
	"file":                  "sf-bay-ferry.zip"
	"url":                   "https://gtfs.sanfranciscobayferry.com/gtfs.zip"
	"name":                  "SF Bay Ferry"
	"mode":                  "FERRY"
	"region":                "bay-area"
	"defaultCity":           "San Francisco, CA"
	"defaultLocode":         "USSFO"
	"tzOffsetMin":           -480
	"codePrefix":            "BF"
	"railOnly":              true
	"mergeTransfers":        false
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "San Francisco Bay Area Water Emergency Transportation Authority (WETA / SF Bay Ferry)"
	"websiteUrl":            "https://sanfranciscobayferry.com/"
	"agencyUrl":             "https://sanfranciscobayferry.com/"
	"termsUrl":              "https://sanfranciscobayferry.com/terms-of-use/"
	"licenseName":           "SF Bay Ferry Open GTFS Schedule Data"
	"license": {
		"name": "SF Bay Ferry Open GTFS Schedule Data"
		"url":  "https://sanfranciscobayferry.com/terms-of-use/"
	}
	"attributionText":    "Ferry schedule data provided by the San Francisco Bay Area Water Emergency Transportation Authority (SF Bay Ferry)."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by WETA or SF Bay Ferry. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "SF Bay Ferry"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All SF Bay Ferry routes connecting San Francisco with Oakland, Alameda, Vallejo, Richmond, South San Francisco, and Treasure Island."
		"excludedSummary":  "Ferry-only agency feed; connecting East Bay and SF local buses are excluded."
		"excludesLocalBus": true
	}
	"stopCities": {
		"7201": "San Francisco, CA"
		"7205": "South San Francisco, CA"
		"7206": "Alameda, CA"
		"7207": "Alameda, CA"
		"7208": "Alameda, CA"
		"7209": "Oakland, CA"
		"7211": "Richmond, CA"
		"7212": "Vallejo, CA"
		"7213": "Vallejo, CA"
		"7215": "Oakland, CA"
		"7216": "Alameda, CA"
	}
}
