package feeds

feeds: "mdot-lrt": {
	"id":                    "mdot-lrt"
	"file":                  "mdot-lrt.zip"
	"url":                   "https://feeds.mta.maryland.gov/gtfs/light-rail"
	"name":                  "Baltimore Light Rail"
	"mode":                  "LRT"
	"region":                "dc-baltimore"
	"defaultCity":           "Baltimore, MD"
	"defaultLocode":         "USBAL"
	"tzOffsetMin":           -300
	"codePrefix":            "BL"
	"railOnly":              true
	"mergeDirectionalStops": true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "Maryland Transit Administration (MDOT MTA)"
	"operatorGroup":         "MDOT MTA"
	"websiteUrl":            "https://www.mta.maryland.gov/schedule?type=light-rail"
	"agencyUrl":             "https://www.mta.maryland.gov/developer-data"
	"termsUrl":              "https://www.mta.maryland.gov/developer-data"
	"licenseName":           "MDOT MTA Open Transit Data"
	"license": {
		"name": "MDOT MTA Open Transit Data"
		"url":  "https://www.mta.maryland.gov/developer-data"
	}
	"attributionText":    "Light RailLink schedule data provided by Maryland Transit Administration (MDOT MTA)."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by MDOT MTA. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "MDOT MTA (feeds.mta.maryland.gov)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Baltimore Light RailLink (Hunt Valley–Downtown Baltimore–BWI Airport–Glen Burnie/Cromwell)."
		"excludedSummary":  "MDOT MTA CityLink, LocalLink, and Express BusLink bus routes."
		"excludesLocalBus": true
	}
	"stopCities": {
		"s7001": "Glen Burnie, MD"
		"s7002": "Glen Burnie, MD"
		"s7003": "BWI Airport, MD"
		"s7004": "BWI Airport, MD"
		"s7029": "Hunt Valley, MD"
		"s7030": "Hunt Valley, MD"
		"s7031": "Hunt Valley, MD"
		"s7032": "Hunt Valley, MD"
		"s7033": "Hunt Valley, MD"
	}
}
