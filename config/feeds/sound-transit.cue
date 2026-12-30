package feeds

feeds: "sound-transit": {
	"agency":      "sound-transit"
	"url":         "https://feeds.soundtransit.org/schedule.zip"
	"name":        "Sound Transit"
	"mode":        "LRT"
	"region":      "seattle"
	"defaultCity": "Seattle, WA"
	"tzOffsetMin": -480
	"codePrefix":  "ST"
	"railOnly":    true
	"frequentBuses": {
		"enabled":                   true
		"minWeekdayTripsPerDir":     24
		"maxDaytimeHeadwayMin":      30
		"daytimeStartMin":           420
		"daytimeEndMin":             1140
		"oppositeSidePairMaxMeters": 75
	}
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://www.soundtransit.org/"
	"license": {
		"name": "Sound Transit OTD Terms of Use"
		"url":  "https://www.soundtransit.org/help-contacts/business-information/open-transit-data-otd/otd-terms-of-use"
	}
	"attributionText":    "Transit schedule data provided by permission of Sound Transit."
	"requiredDisclaimer": "WaitGrade is an independent project and is not affiliated with, sponsored by, or endorsed by Sound Transit. Data is provided on an 'as is' basis without warranty."
	"hostProvider":       "Sound Transit OTD"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Sound Transit Link light rail (1 Line, 2 Line, T Line), Sounder commuter rail (N Line, S Line), and frequent ST Express bus routes (24+ weekday trips per direction or ≤ 30 min daytime headways)."
		"excludedSummary":  "Infrequent or peak-only ST Express regional bus routes."
		"excludesLocalBus": false
	}
	"stopCities": {
		"S05": "Federal Way, WA"
	}
}
