package feeds

feeds: "sf-bay-ferry": {
	"agency":                "sf-bay-ferry"
	"url":                   "https://gtfs.sanfranciscobayferry.com/gtfs.zip"
	"name":                  "SF Bay Ferry"
	"mode":                  "FERRY"
	"region":                "bay-area"
	"defaultCity":           "San Francisco, CA"
	"tzOffsetMin":           -480
	"codePrefix":            "BF"
	"railOnly":              true
	"mergeTransfers":        false
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://sanfranciscobayferry.com/"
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
		"7209": "Oakland, CA"
		"7215": "Oakland, CA"
	}
}
