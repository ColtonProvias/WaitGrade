package feeds

feeds: "mdot-metro": {
	"id":                    "mdot-metro"
	"file":                  "mdot-metro.zip"
	"url":                   "https://feeds.mta.maryland.gov/gtfs/metro"
	"name":                  "Baltimore Metro"
	"mode":                  "METRO"
	"region":                "dc-baltimore"
	"defaultCity":           "Baltimore, MD"
	"defaultLocode":         "USBAL"
	"tzOffsetMin":           -300
	"codePrefix":            "BM"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"locationHint":          "Baltimore, MD · MDOT MTA Metro SubwayLink"
	"agencyName":            "Maryland Transit Administration (MDOT MTA)"
	"agencyUrl":             "https://www.mta.maryland.gov/developer-data"
	"termsUrl":              "https://www.mta.maryland.gov/developer-data"
	"licenseName":           "MDOT MTA Open Transit Data"
	"attributionText":       "Metro SubwayLink schedule data provided by Maryland Transit Administration (MDOT MTA)."
	"requiredDisclaimer":    "WaitGrade is not affiliated with or endorsed by MDOT MTA. Schedule data is provided 'as is' without warranty."
	"hostProvider":          "MDOT MTA (feeds.mta.maryland.gov)"
	"feedKind":              "gtfs-static-regular"
	"stopCities": {
		"s0001": "Owings Mills, MD"
		"s0002": "Owings Mills, MD"
	}
}
