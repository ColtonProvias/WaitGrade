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
	"agencyName":            "Seattle Monorail Services / City of Seattle"
	"websiteUrl":            "https://www.seattlemonorail.com/"
	"agencyUrl":             "https://www.seattlemonorail.com/"
	"termsUrl":              "https://www.seattlemonorail.com/"
	"licenseName":           "Seattle Monorail Services GTFS Open Data"
	"license": {
		"name": "Seattle Monorail Services GTFS Open Data"
		"url":  "https://www.seattlemonorail.com/"
	}
	"attributionText":    "Schedule data published by Seattle Monorail Services."
	"requiredDisclaimer": "WaitGrade is an independent site and is not affiliated with, sponsored by, or endorsed by Seattle Monorail Services or the City of Seattle. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "GitHub (Seattle Monorail Services)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Seattle Center Monorail elevated fixed-guideway shuttle (Westlake Center–Seattle Center)."
		"excludedSummary":  "Fixed-guideway monorail only; local Seattle buses are excluded."
		"excludesLocalBus": true
	}
}
