package feeds

feeds: "metrolink": {
	"id":                    "metrolink"
	"file":                  "metrolink.zip"
	"url":                   "https://metrolinktrains.com/globalassets/about/gtfs/gtfs.zip"
	"name":                  "Metrolink"
	"mode":                  "RAIL"
	"region":                "los-angeles"
	"defaultCity":           "Los Angeles, CA"
	"defaultLocode":         "USLAX"
	"tzOffsetMin":           -480
	"codePrefix":            "ML"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "Southern California Regional Rail Authority (Metrolink)"
	"websiteUrl":            "https://metrolinktrains.com/"
	"agencyUrl":             "https://metrolinktrains.com/"
	"termsUrl":              "https://metrolinktrains.com/about/agency/open-data/"
	"licenseName":           "SCRRA Metrolink Open Transit Data"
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
		"102": "Burbank, CA"
		"103": "Chatsworth, CA"
		"105": "El Monte, CA"
		"106": "Glendale, CA"
		"109": "Pomona, CA"
		"113": "Van Nuys, CA"
		"120": "Pomona, CA"
		"123": "Riverside, CA"
		"124": "San Bernardino, CA"
		"128": "Anaheim, CA"
		"140": "Irvine, CA"
		"144": "Oceanside, CA"
		"170": "Burbank, CA"
		"174": "Fullerton, CA"
		"185": "San Bernardino, CA"
		"186": "Burbank, CA"
	}
}
