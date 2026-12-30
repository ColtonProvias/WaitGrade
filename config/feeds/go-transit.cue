package feeds

feeds: "go-transit": {
	"agency":      "metrolinx"
	"url":         "https://assets.metrolinx.com/raw/upload/Documents/Metrolinx/Open%20Data/GO-GTFS.zip"
	"name":        "GO Transit"
	"mode":        "RAIL"
	"region":      "toronto"
	"defaultCity": "Toronto, ON"
	"tzOffsetMin": -300
	"codePrefix":  "GO"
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
	"websiteUrl":            "https://www.gotransit.com/"
	"license": {
		"name": "Metrolinx Open Data"
		"url":  "https://www.metrolinx.com/en/about-us/open-data"
	}
	"attributionText":    "Schedule data provided by Metrolinx Open Data for GO Transit."
	"requiredDisclaimer": "WaitGrade is an independent site and is not affiliated with, sponsored by, or endorsed by Metrolinx or GO Transit. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "Metrolinx Open Data"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All seven GO Transit commuter rail corridors (Lakeshore West/East, Kitchener, Barrie, Stouffville, Richmond Hill, Milton) and frequent GO bus routes (24+ weekday trips per direction or ≤ 30 min daytime headways)."
		"excludedSummary":  "Infrequent or peak-only GO regional bus routes and local municipal bus agencies."
		"excludesLocalBus": false
	}
	"stopCities": {
		"GE": "Georgetown, ON"
		"AC": "Acton, ON"
		"MK": "Markham, ON"
		"ST": "Stouffville, ON"
		"LI": "Stouffville, ON"
		"KC": "King City, ON"
		"BD": "Bradford, ON"
	}
}
