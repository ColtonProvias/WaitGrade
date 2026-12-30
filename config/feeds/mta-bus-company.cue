package feeds

feeds: "mta-bus-company": {
	"agency":               "mta"
	"url":                  "https://rrgtfsfeeds.s3.amazonaws.com/gtfs_busco.zip"
	"redistributionPolicy": "derived_only"
	"name":                 "MTA Bus Company"
	"mode":                 "BUS"
	"region":               "nyc"
	"defaultCity":          "New York, NY"
	"tzOffsetMin":          -300
	"codePrefix":           "BC"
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
		"Q52+",
		"Q53+",
		"Q70+",
	]
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://www.mta.info/agency/new-york-city-transit"
	"license": {
		"name": "MTA Data Feeds Terms and Conditions"
		"url":  "https://www.mta.info/developers/terms-and-conditions"
	}
	"attributionText":    "Regular GTFS schedule data provided by the Metropolitan Transportation Authority (MTA Bus Company)."
	"requiredDisclaimer": "WaitGrade is an independent site and is not licensed by, affiliated with, or endorsed by the MTA. Regular GTFS reflects base timetables 'as is' without warranty of accuracy, completeness, or timeliness."
	"hostProvider":       "MTA AWS S3"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "MTA Bus Company Select Bus Service (Q52-SBS, Q53-SBS, Q70-SBS LaGuardia Link) and frequent local bus routes (60+ weekday trips per direction or ≤ 12 min daytime headways)."
		"excludedSummary":  "Lower-frequency local, peak-only, and express bus routes."
		"excludesLocalBus": false
	}
}
