package feeds

feeds: "lametro-rail": {
	"id":                    "lametro-rail"
	"file":                  "lametro-rail.zip"
	"url":                   "https://gitlab.com/LACMTA/gtfs_rail/raw/master/gtfs_rail.zip"
	"name":                  "LA Metro Rail"
	"mode":                  "LRT"
	"region":                "los-angeles"
	"defaultCity":           "Los Angeles, CA"
	"defaultLocode":         "USLAX"
	"tzOffsetMin":           -480
	"codePrefix":            "LA"
	"railOnly":              true
	"mergeTransfers":        true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "Los Angeles County Metropolitan Transportation Authority (LA Metro)"
	"operatorGroup":         "LA Metro"
	"websiteUrl":            "https://www.metro.net/"
	"agencyUrl":             "https://developer.metro.net/"
	"termsUrl":              "https://developer.metro.net/terms-of-use/"
	"licenseName":           "LA Metro Open Data Agreement"
	"license": {
		"name": "LA Metro Open Data Agreement"
		"url":  "https://developer.metro.net/terms-of-use/"
	}
	"attributionText":    "Metro Rail (A, B, C, D, E, K Lines) schedule data provided by LA Metro."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by LA Metro (LACMTA). Schedule data is provided 'as is' without warranty."
	"hostProvider":       "LA Metro GitLab (gitlab.com/LACMTA)"
	"publicCommentUrl":   "https://boardagendas.metro.net/contact/"
	"publicCommentLabel": "LA Metro Board Public Comment"
	"riderAdvocacyUrl":   "https://www.movela.org/our_successes"
	"riderAdvocacyLabel": "Move LA"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All LA Metro subway lines (B Red, D Purple) and light rail lines (A Blue, C Green, E Expo, K Crenshaw)."
		"excludedSummary":  "LA Metro local, Rapid, and express buses (G & J Line BRT are in the separate LA Metro BRT feed)."
		"excludesLocalBus": true
	}
	"stopCities": {
		"80101S":  "Long Beach, CA"
		"801103S": "Pomona, CA"
		"80132S":  "Culver City, CA"
		"80138S":  "Santa Monica, CA"
		"80139S":  "Santa Monica, CA"
		"80417S":  "Pasadena, CA"
		"80418S":  "Pasadena, CA"
		"80419S":  "Pasadena, CA"
		"80420S":  "Pasadena, CA"
		"80421S":  "Pasadena, CA"
		"80701S":  "Inglewood, CA"
		"80702S":  "Inglewood, CA"
	}
}
