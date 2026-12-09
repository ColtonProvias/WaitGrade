package feeds

feeds: "up-express": {
	"id":                    "up-express"
	"file":                  "up-express.zip"
	"url":                   "https://assets.metrolinx.com/raw/upload/Documents/Metrolinx/Open%20Data/UP-GTFS.zip"
	"name":                  "UP Express"
	"mode":                  "RAIL"
	"region":                "toronto"
	"defaultCity":           "Toronto, ON"
	"defaultLocode":         "CATOR"
	"tzOffsetMin":           -300
	"codePrefix":            "UP"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": false
	"locationHint":          "Toronto, ON · Union Pearson Express"
	"agencyName":            "Metrolinx / Union Pearson Express"
	"agencyUrl":             "https://www.upexpress.com/"
	"termsUrl":              "https://www.metrolinx.com/en/about-us/open-data"
	"licenseName":           "Metrolinx Open Data"
	"attributionText":       "Schedule data provided by Metrolinx Open Data for Union Pearson Express."
	"requiredDisclaimer":    "WaitGrade is an independent site and is not affiliated with, sponsored by, or endorsed by Metrolinx or UP Express. Schedule data is provided 'as is' without warranty."
	"hostProvider":          "Metrolinx Open Data"
	"feedKind":              "gtfs-static-regular"
	"stopCities": {
		"PA": "Mississauga, ON"
	}
}
