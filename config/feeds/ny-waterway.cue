package feeds

feeds: "ny-waterway": {
	"id":                    "ny-waterway"
	"file":                  "ny-waterway.zip"
	"url":                   "https://nywaterway.connexionz.net/rtt/public/resource/gtfs.zip"
	"name":                  "NY Waterway"
	"mode":                  "FERRY"
	"region":                "nyc"
	"defaultCity":           "New York, NY"
	"defaultLocode":         "USNYC"
	"tzOffsetMin":           -300
	"codePrefix":            "NW"
	"railOnly":              true
	"mergeTransfers":        false
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "NY Waterway"
	"websiteUrl":            "https://www.nywaterway.com/"
	"agencyUrl":             "https://www.nywaterway.com/"
	"termsUrl":              "https://www.nywaterway.com/TermsAndConditions.aspx"
	"licenseName":           "NY Waterway GTFS Schedule Data"
	"license": {
		"name": "NY Waterway GTFS Schedule Data"
		"url":  "https://www.nywaterway.com/TermsAndConditions.aspx"
	}
	"attributionText":    "Hudson River ferry schedule data provided by NY Waterway."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by NY Waterway. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "NY Waterway Connexionz"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "NY Waterway Hudson River and Raritan Bay ferry routes between New Jersey terminals and Manhattan."
		"excludedSummary":  "NY Waterway Midtown connecting shuttle buses."
		"excludesLocalBus": true
	}
	"stopCities": {
		"2":  "Belford, NJ"
		"5":  "Edgewater, NJ"
		"8":  "Haverstraw, NY"
		"9":  "Hoboken, NJ"
		"10": "Hoboken, NJ"
		"11": "Weehawken, NJ"
		"12": "Jersey City, NJ"
		"13": "Weehawken, NJ"
		"16": "Ossining, NY"
		"17": "Jersey City, NJ"
		"20": "Jersey City, NJ"
		"30": "South Amboy, NJ"
	}
}
