package feeds

feeds: "path": {
	"id":                    "path"
	"file":                  "path.zip"
	"url":                   "https://data.trilliumtransit.com/gtfs/path-nj-us/path-nj-us.zip"
	"name":                  "PATH"
	"mode":                  "METRO"
	"region":                "nyc"
	"defaultCity":           "New York, NY"
	"defaultLocode":         "USNYC"
	"tzOffsetMin":           -300
	"codePrefix":            "PT"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"branding": {
		"defaultShortName": "PATH"
		"defaultColor":     "#005EA5"
	}
	"agencyName":  "Port Authority Trans-Hudson Corporation (PATH)"
	"websiteUrl":  "https://www.panynj.gov/path/en/index.html"
	"agencyUrl":   "https://www.panynj.gov/path/en/schedules-maps.html"
	"termsUrl":    "https://www.panynj.gov/port-authority/en/general-information/terms-of-use.html"
	"licenseName": "PATH GTFS Schedule Feed"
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
	"stopCities": {
		"26722": "New York, NY"
		"26723": "New York, NY"
		"26724": "New York, NY"
		"26725": "New York, NY"
		"26726": "New York, NY"
		"26727": "Jersey City, NJ"
		"26728": "Jersey City, NJ"
		"26729": "Harrison, NJ"
		"26730": "Hoboken, NJ"
		"26731": "Jersey City, NJ"
		"26732": "Jersey City, NJ"
		"26733": "Newark, NJ"
		"26734": "New York, NY"
	}
}
