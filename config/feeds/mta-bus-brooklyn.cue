package feeds

feeds: "mta-bus-brooklyn": {
	"agency":               "mta"
	"url":                  "https://rrgtfsfeeds.s3.amazonaws.com/gtfs_b.zip"
	"redistributionPolicy": "derived_only"
	"name":                 "MTA Bus — Brooklyn"
	"mode":                 "BUS"
	"region":               "nyc"
	"defaultCity":          "Brooklyn, NY"
	"tzOffsetMin":          -300
	"codePrefix":           "BK"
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
		"B44+",
		"B46+",
		"B82+",
	]
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://www.mta.info/agency/new-york-city-transit"
	"license": {
		"name": "MTA Data Feeds Terms and Conditions"
		"url":  "https://www.mta.info/developers/terms-and-conditions"
	}
	"attributionText":    "Regular GTFS schedule data provided by the Metropolitan Transportation Authority (MTA NYC Transit Brooklyn Bus)."
	"requiredDisclaimer": "WaitGrade is an independent site and is not licensed by, affiliated with, or endorsed by the MTA. Regular GTFS reflects base timetables 'as is' without warranty of accuracy, completeness, or timeliness."
	"hostProvider":       "MTA AWS S3"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Brooklyn Select Bus Service (B44-SBS, B46-SBS, B82-SBS) and frequent local bus routes (60+ weekday trips per direction or ≤ 12 min daytime headways)."
		"excludedSummary":  "Lower-frequency local, peak-only, and express bus routes."
		"excludesLocalBus": false
	}
}
