package feeds

feeds: "yrt": {
	"agency":      "yrt"
	"url":         "https://files.mobilitydatabase.org/mdb-728/latest.zip"
	"name":        "YRT"
	"mode":        "BUS"
	"region":      "toronto"
	"defaultCity": "Markham, ON"
	"tzOffsetMin": -300
	"codePrefix":  "YR"
	"railOnly":    true
	"frequentBuses": {
		"enabled":                   true
		"maxDaytimeHeadwayMin":      30
		"minWeekdayTripsPerDir":     24
		"daytimeStartMin":           420
		"daytimeEndMin":             1140
		"oppositeSidePairMaxMeters": 75
	}
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://www.yrt.ca/"
	"license": {
		"name": "YRT Open Data Licence Agreement"
		"url":  "https://www.yrt.ca/about-yrt/open-data/"
	}
	"attributionText":    "Contains public transit Information made available under YRT's Open Data Licence, via Mobility Database."
	"requiredDisclaimer": "WaitGrade is an independent site and is not affiliated with or endorsed by York Region Transit or the Regional Municipality of York. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "Mobility Database (mdb-728)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Frequent York Region Transit (YRT) and Viva rapid transit bus routes (at least 24 weekday trips per direction or daytime headways of 30 min or better)."
		"excludedSummary":  "Infrequent local, school-special, and low-frequency rural routes."
		"excludesLocalBus": false
	}
}
