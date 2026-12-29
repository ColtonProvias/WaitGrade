package feeds

feeds: "lametro-rail": {
	"agency":                "la-metro"
	"url":                   "https://gitlab.com/LACMTA/gtfs_rail/raw/master/gtfs_rail.zip"
	"name":                  "LA Metro Rail"
	"mode":                  "LRT"
	"region":                "los-angeles"
	"defaultCity":           "Los Angeles, CA"
	"tzOffsetMin":           -480
	"codePrefix":            "LA"
	"railOnly":              true
	"mergeTransfers":        true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://www.metro.net/"
	"license": {
		"name": "LA Metro Open Data Agreement"
		"url":  "https://developer.metro.net/terms-of-use/"
	}
	"attributionText":    "Metro Rail (A, B, C, D, E, K Lines) schedule data provided by LA Metro."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by LA Metro (LACMTA). Schedule data is provided 'as is' without warranty."
	"hostProvider":       "LA Metro GitLab (gitlab.com/LACMTA)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All LA Metro subway lines (B Red, D Purple) and light rail lines (A Blue, C Green, E Expo, K Crenshaw)."
		"excludedSummary":  "LA Metro local, Rapid, and express buses (G & J Line BRT are in the separate LA Metro BRT feed)."
		"excludesLocalBus": true
	}
	"stopCities": {
		"80701S": "Inglewood, CA"
		"80702S": "Inglewood, CA"
	}
}
