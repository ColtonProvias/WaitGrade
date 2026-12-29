package feeds

feeds: "path": {
	"agency":                "path"
	"url":                   "https://data.trilliumtransit.com/gtfs/path-nj-us/path-nj-us.zip"
	"name":                  "PATH"
	"mode":                  "METRO"
	"region":                "nyc"
	"defaultCity":           "New York, NY"
	"tzOffsetMin":           -300
	"codePrefix":            "PT"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"branding": {
		"defaultShortName": "PATH"
		"defaultColor":     "#005EA5"
	}
	"websiteUrl": "https://www.panynj.gov/path/en/index.html"
	"license": {
		"name": "PATH GTFS Schedule Feed"
		"url":  "https://www.panynj.gov/port-authority/en/general-information/terms-of-use.html"
	}
	"attributionText":    "Schedule data published for Port Authority Trans-Hudson (PATH), hosted via Trillium / Optibus."
	"requiredDisclaimer": "WaitGrade is an independent site and is not affiliated with or endorsed by the Port Authority of New York and New Jersey or PATH. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "Trillium / Optibus"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All four PATH rapid transit routes linking Newark, Journal Square, Hoboken, World Trade Center, and 33rd Street."
		"excludedSummary":  "Rail-only agency feed; connecting NYC and NJ local buses are excluded."
		"excludesLocalBus": true
	}
}
