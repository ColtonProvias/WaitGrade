package feeds

feeds: "mta-bus-queens": {
	"agency":               "mta"
	"url":                  "https://rrgtfsfeeds.s3.amazonaws.com/gtfs_q.zip"
	"redistributionPolicy": "derived_only"
	"name":                 "MTA Bus — Queens"
	"mode":                 "BUS"
	"region":               "nyc"
	"defaultCity":          "Queens, NY"
	"tzOffsetMin":          -300
	"codePrefix":           "QN"
	"railOnly":             false
	"frequentBuses": {
		"enabled":                   true
		"minWeekdayTripsPerDir":     60
		"maxDaytimeHeadwayMin":      12
		"daytimeStartMin":           420
		"daytimeEndMin":             1140
		"oppositeSidePairMaxMeters": 75
	}
	"brtRouteIds": [
		"Q44+",
	]
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://www.mta.info/agency/new-york-city-transit"
	"license": {
		"name": "MTA Data Feeds Terms and Conditions"
		"url":  "https://www.mta.info/developers/terms-and-conditions"
	}
	"attributionText":    "Regular GTFS schedule data provided by the Metropolitan Transportation Authority (MTA NYC Transit Queens Bus)."
	"requiredDisclaimer": "WaitGrade is an independent site and is not licensed by, affiliated with, or endorsed by the MTA. Regular GTFS reflects base timetables 'as is' without warranty of accuracy, completeness, or timeliness."
	"hostProvider":       "MTA AWS S3"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Queens Select Bus Service (Q44-SBS) and frequent local bus routes (60+ weekday trips per direction or ≤ 12 min daytime headways)."
		"excludedSummary":  "Lower-frequency local, peak-only, and express bus routes."
		"excludesLocalBus": false
	}
}
