package feeds

feeds: "rioc-tram": {
	"agency":                "rioc-tram"
	"url":                   "https://data.trilliumtransit.com/gtfs/rooseveltisland-ny-us/rooseveltisland-ny-us.zip"
	"name":                  "Roosevelt Island Tram"
	"mode":                  "LRT"
	"region":                "nyc"
	"defaultCity":           "New York, NY"
	"tzOffsetMin":           -300
	"codePrefix":            "RT"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://rioc.ny.gov/302/Tram"
	"license": {
		"name": "RIOC Public GTFS Schedule Feed"
		"url":  "https://rioc.ny.gov/"
	}
	"attributionText":    "Roosevelt Island Aerial Tramway schedule data provided by the Roosevelt Island Operating Corporation (RIOC)."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by RIOC. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "Trillium Transit"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Roosevelt Island Aerial Tramway between Midtown Manhattan (59th St/2nd Ave) and Roosevelt Island."
		"excludedSummary":  "Roosevelt Island Red Bus island circulator shuttles."
		"excludesLocalBus": true
	}
}
