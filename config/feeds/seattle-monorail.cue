package feeds

feeds: "seattle-monorail": {
	"agency":                "seattle-monorail"
	"url":                   "https://github.com/Seattle-Monorail-Services/gtfs/raw/refs/heads/main/96_gtfs.zip"
	"name":                  "Seattle Monorail"
	"mode":                  "LRT"
	"region":                "seattle"
	"defaultCity":           "Seattle, WA"
	"tzOffsetMin":           -480
	"codePrefix":            "SM"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": false
	"websiteUrl":            "https://www.seattlemonorail.com/"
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
