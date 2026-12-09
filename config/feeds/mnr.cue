package feeds

feeds: "mnr": {
	"id":                    "mnr"
	"file":                  "mnr.zip"
	"url":                   "https://rrgtfsfeeds.s3.amazonaws.com/gtfsmnr.zip"
	"name":                  "Metro-North"
	"mode":                  "RAIL"
	"region":                "nyc"
	"defaultCity":           "Hudson Valley & CT"
	"defaultLocode":         "USNYC"
	"tzOffsetMin":           -300
	"codePrefix":            "MN"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": false
	"locationHint":          "NYC & Hudson Valley / CT · Metro-North"
	"stopCities": {
		"1":   "New York, NY"
		"4":   "New York, NY"
		"124": "Stamford, CT"
		"149": "New Haven, CT"
	}
}
