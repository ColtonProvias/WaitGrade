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
	"locationHint":          "Greater Philadelphia, PA & NJ/DE · SEPTA Regional Rail"
	"agencyName":            "Southeastern Pennsylvania Transportation Authority (SEPTA)"
	"agencyUrl":             "https://www3.septa.org/developer/"
	"termsUrl":              "https://www.septa.org/terms-of-use/"
	"licenseName":           "SEPTA GTFS Open Data Terms"
	"attributionText":       "SEPTA Regional Rail GTFS schedule data provided by the Southeastern Pennsylvania Transportation Authority."
	"requiredDisclaimer":    "WaitGrade is not affiliated with or endorsed by SEPTA. Schedule data is provided 'as is' without warranty."
	"hostProvider":          "SEPTA Developer Portal (www3.septa.org)"
	"feedKind":              "gtfs-static-regular"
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
