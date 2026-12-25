package feeds

feeds: "septa-rail": {
	"id":                    "septa-rail"
	"file":                  "septa-rail.zip"
	"url":                   "https://www3.septa.org/developer/google_rail.zip"
	"name":                  "SEPTA Regional Rail"
	"mode":                  "RAIL"
	"region":                "philadelphia"
	"defaultCity":           "Philadelphia, PA"
	"defaultLocode":         "USPHL"
	"tzOffsetMin":           -300
	"codePrefix":            "SR"
	"railOnly":              true
	"mergeTransfers":        true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "Southeastern Pennsylvania Transportation Authority (SEPTA)"
	"operatorGroup":         "SEPTA"
	"websiteUrl":            "https://www.septa.org/"
	"agencyUrl":             "https://www3.septa.org/developer/"
	"termsUrl":              "https://www.septa.org/terms-of-use/"
	"licenseName":           "SEPTA GTFS Open Data Terms"
	"license": {
		"name": "SEPTA GTFS Open Data Terms"
		"url":  "https://www.septa.org/terms-of-use/"
	}
	"attributionText":    "SEPTA Regional Rail GTFS schedule data provided by the Southeastern Pennsylvania Transportation Authority."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by SEPTA. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "SEPTA Developer Portal (www3.septa.org)"
	"publicCommentUrl":   "https://www.septa.org/about/septa-board/"
	"publicCommentLabel": "SEPTA Board Public Comment"
	"riderAdvocacyUrl":   "https://www.transitforwardphilly.org/"
	"riderAdvocacyLabel": "Transit Forward Philadelphia"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All 13 SEPTA Regional Rail commuter lines serving Center City Philadelphia, PHL Airport, and PA/NJ/DE suburbs."
		"excludedSummary":  "SEPTA local/suburban buses (SEPTA rapid transit & trolleys are in the separate SEPTA Metro feed)."
		"excludesLocalBus": true
	}
	"stopCities": {
		"90201": "Newark, DE"
		"90203": "Wilmington, DE"
		"90226": "Norristown, PA"
		"90228": "Norristown, PA"
		"90327": "Trenton, NJ"
		"90506": "Paoli, PA"
		"90518": "Ardmore, PA"
		"90538": "Doylestown, PA"
		"90701": "Trenton, NJ"
	}
}
