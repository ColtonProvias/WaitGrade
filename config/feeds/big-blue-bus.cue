package feeds

feeds: "big-blue-bus": {
	"agency":      "big-blue-bus"
	"url":         "https://gtfs.bigbluebus.com/current.zip"
	"name":        "Big Blue Bus"
	"mode":        "BUS"
	"region":      "los-angeles"
	"defaultCity": "Santa Monica, CA"
	"tzOffsetMin": -480
	"codePrefix":  "BBB"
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
	"websiteUrl":            "https://www.bigbluebus.com/"
	"license": {
		"name": "City of Santa Monica Big Blue Bus GTFS Service"
		"url":  "https://gtfs.bigbluebus.com/"
	}
	"attributionText":    "Schedule data provided by City of Santa Monica Big Blue Bus."
	"requiredDisclaimer": "WaitGrade is an independent site and is not affiliated with or endorsed by Big Blue Bus or the City of Santa Monica. Data is provided 'as is' without warranty."
	"hostProvider":       "Big Blue Bus GTFS Service (gtfs.bigbluebus.com)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Frequent Big Blue Bus routes serving Santa Monica and West Los Angeles (at least 24 weekday trips per direction or daytime headways of 30 min or better)."
		"excludedSummary":  "Low-frequency local routes that do not meet the frequent daytime threshold."
		"excludesLocalBus": false
	}
}
