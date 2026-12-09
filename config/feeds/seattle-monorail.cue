package feeds

feeds: "seattle-monorail": {
	"id":                    "seattle-monorail"
	"file":                  "seattle-monorail.zip"
	"url":                   "https://github.com/Seattle-Monorail-Services/gtfs/raw/refs/heads/main/96_gtfs.zip"
	"name":                  "Seattle Monorail"
	"mode":                  "LRT"
	"region":                "seattle"
	"defaultCity":           "Seattle, WA"
	"defaultLocode":         "USSEA"
	"tzOffsetMin":           -480
	"codePrefix":            "SM"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": false
	"locationHint":          "Seattle, WA · Seattle Center Monorail"
	"agencyName":            "Seattle Monorail Services / City of Seattle"
	"agencyUrl":             "https://www.seattlemonorail.com/"
	"termsUrl":              "https://www.seattlemonorail.com/"
	"licenseName":           "Seattle Monorail Services GTFS Open Data"
	"attributionText":       "Schedule data published by Seattle Monorail Services."
	"requiredDisclaimer":    "WaitGrade is an independent site and is not affiliated with, sponsored by, or endorsed by Seattle Monorail Services or the City of Seattle. Schedule data is provided 'as is' without warranty."
	"hostProvider":          "GitHub (Seattle Monorail Services)"
	"feedKind":              "gtfs-static-regular"
}
