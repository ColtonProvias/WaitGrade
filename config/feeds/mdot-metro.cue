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
	"agencyName":            "Maryland Transit Administration (MDOT MTA)"
	"operatorGroup":         "MDOT MTA"
	"websiteUrl":            "https://www.mta.maryland.gov/schedule?type=metro-subway"
	"agencyUrl":             "https://www.mta.maryland.gov/developer-data"
	"termsUrl":              "https://www.mta.maryland.gov/developer-data"
	"licenseName":           "MDOT MTA Open Transit Data"
	"license": {
		"name": "MDOT MTA Open Transit Data"
		"url":  "https://www.mta.maryland.gov/developer-data"
	}
	"attributionText":    "Metro SubwayLink schedule data provided by Maryland Transit Administration (MDOT MTA)."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by MDOT MTA. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "MDOT MTA (feeds.mta.maryland.gov)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Baltimore Metro SubwayLink (Owings Mills–Johns Hopkins Hospital)."
		"excludedSummary":  "MDOT MTA CityLink, LocalLink, and commuter bus routes."
		"excludesLocalBus": true
	}
	"stopCities": {
		"s0001": "Owings Mills, MD"
		"s0002": "Owings Mills, MD"
	}
}
