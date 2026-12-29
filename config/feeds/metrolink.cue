package feeds

feeds: "metrolink": {
	"agency":                "metrolink"
	"url":                   "https://metrolinktrains.com/globalassets/about/gtfs/gtfs.zip"
	"name":                  "Metrolink"
	"mode":                  "RAIL"
	"region":                "los-angeles"
	"defaultCity":           "Los Angeles, CA"
	"tzOffsetMin":           -480
	"codePrefix":            "ML"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://metrolinktrains.com/"
	"license": {
		"name": "SCRRA Metrolink Open Transit Data"
		"url":  "https://metrolinktrains.com/about/agency/open-data/"
	}
	"attributionText":    "Metrolink regional rail schedule data provided by the Southern California Regional Rail Authority."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by SCRRA or Metrolink. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "Metrolink (metrolinktrains.com)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All Metrolink commuter rail lines (Antelope Valley, Ventura County, San Bernardino, Riverside, Orange County, 91/Perris Valley, Inland Empire–OC, Arrow)."
		"excludedSummary":  "Connecting county and municipal local bus routes."
		"excludesLocalBus": true
	}
	"stopCities": {
		"103": "Chatsworth, CA"
		"113": "Van Nuys, CA"
	}
}
