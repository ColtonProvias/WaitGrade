package feeds

feeds: "metra": {
	"id":                    "metra"
	"file":                  "metra.zip"
	"url":                   "https://schedules.metrarail.com/gtfs/schedule.zip"
	"name":                  "Metra"
	"mode":                  "RAIL"
	"region":                "chicago"
	"defaultCity":           "Chicagoland, IL"
	"defaultLocode":         "USCHI"
	"tzOffsetMin":           -360
	"codePrefix":            "MT"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": false
	"locationHint":          "Chicagoland · Metra Commuter Rail"
	"stopCities": {
		"CUS":        "Chicago, IL"
		"OTC":        "Chicago, IL"
		"MILLENNIUM": "Chicago, IL"
		"LSS":        "Chicago, IL"
		"EVANSTON":   "Evanston, IL"
		"NAPERVILLE": "Naperville, IL"
		"JOLIET":     "Joliet, IL"
		"AURORA":     "Aurora, IL"
		"51ST-53RD":  "Chicago, IL"
	}
}
