package feeds

feeds: "marc": {
	"id":                    "marc"
	"file":                  "marc.zip"
	"url":                   "https://feeds.mta.maryland.gov/gtfs/marc"
	"name":                  "MARC Train"
	"mode":                  "RAIL"
	"region":                "dc-baltimore"
	"defaultCity":           "Baltimore, MD"
	"defaultLocode":         "USBAL"
	"tzOffsetMin":           -300
	"codePrefix":            "MC"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "Maryland Transit Administration (MDOT MTA)"
	"operatorGroup":         "MDOT MTA"
	"websiteUrl":            "https://www.mta.maryland.gov/schedule?type=marc-train"
	"agencyUrl":             "https://www.mta.maryland.gov/developer-data"
	"termsUrl":              "https://www.mta.maryland.gov/developer-data"
	"licenseName":           "MDOT MTA Open Transit Data"
	"license": {
		"name": "MDOT MTA Open Transit Data"
		"url":  "https://www.mta.maryland.gov/developer-data"
	}
	"attributionText":    "MARC commuter rail schedules provided by Maryland Transit Administration (MDOT MTA)."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by MDOT MTA or MARC. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "MDOT MTA (feeds.mta.maryland.gov)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All three MARC commuter rail lines (Penn, Camden, Brunswick)."
		"excludedSummary":  "MDOT MTA Commuter Bus and local bus routes."
		"excludesLocalBus": true
	}
	"stopMerges": [
		{
			"target": "12002"
			"aliases": [
				"11980",
			]
			"name": "Baltimore Penn Station"
		},
		{
			"target": "11984"
			"aliases": [
				"11993",
			]
			"name": "BWI Rail Station"
		},
		{
			"target": "11988"
			"aliases": [
				"11989",
			]
			"name": "New Carrollton"
		},
		{
			"target": "11995"
			"aliases": [
				"11981",
			]
			"name": "West Baltimore"
		},
		{
			"target": "11959"
			"aliases": [
				"11957",
			]
			"name": "Silver Spring"
		},
		{
			"target": "11962"
			"aliases": [
				"11954",
			]
			"name": "Rockville"
		},
		{
			"target": "12018"
			"aliases": [
				"12015",
			]
			"name": "College Park"
		},
		{
			"target": "12019"
			"aliases": [
				"12014",
			]
			"name": "Greenbelt"
		},
		{
			"target": "11964"
			"aliases": [
				"11952",
			]
			"name": "Gaithersburg"
		},
		{
			"target": "11944"
			"aliases": [
				"11972",
			]
			"name": "Frederick"
		},
	]
	"stopCities": {
		"11940": "Martinsburg, WV"
		"11942": "Harpers Ferry, WV"
		"11974": "Harpers Ferry, WV"
		"11944": "Frederick, MD"
		"11958": "Washington, DC"
		"11959": "Silver Spring, MD"
		"11962": "Rockville, MD"
		"11964": "Gaithersburg, MD"
		"11984": "BWI Airport, MD"
		"11988": "New Carrollton, MD"
		"12018": "College Park, MD"
		"12019": "Greenbelt, MD"
	}
}
