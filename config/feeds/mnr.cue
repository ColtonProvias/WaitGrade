package feeds

feeds: "mnr": {
	"agency":                "mta"
	"url":                   "https://rrgtfsfeeds.s3.amazonaws.com/gtfsmnr.zip"
	"name":                  "Metro-North"
	"mode":                  "RAIL"
	"region":                "nyc"
	"defaultCity":           "New York, NY"
	"tzOffsetMin":           -300
	"codePrefix":            "MN"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": false
	"branding": {
		"preferLongName": true
		"defaultColor":   "#D6002E"
	}
	"websiteUrl": "https://www.mta.info/agency/metro-north-railroad"
	"license": {
		"name": "MTA Data Feeds Terms and Conditions"
		"url":  "https://www.mta.info/developers/terms-and-conditions"
	}
	"attributionText":    "Schedule data provided by the Metropolitan Transportation Authority (MTA Metro-North Railroad; East-of-Hudson lines, with short-term service adjustments)."
	"requiredDisclaimer": "WaitGrade is an independent site and is not licensed by, affiliated with, or endorsed by the MTA. Schedule data is provided 'as is' without warranty of accuracy, completeness, or timeliness."
	"hostProvider":       "MTA AWS S3"
	"feedKind":           "gtfs-static-supplemented"
	"coverage": {
		"includedSummary":  "Metro-North Hudson, Harlem, and New Haven lines (plus New Canaan, Danbury, and Waterbury branches)."
		"excludedSummary":  "Hudson Rail Link feeder buses and West-of-Hudson bus connections."
		"excludesLocalBus": true
	}
	"stopCities": {
		"1":   "New York, NY"
		"4":   "New York, NY"
		"124": "Stamford, CT"
		"149": "New Haven, CT"
	}
}
