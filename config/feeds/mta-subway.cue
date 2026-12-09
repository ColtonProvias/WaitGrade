package feeds

feeds: "mta-subway": {
	"id":                    "mta-subway"
	"file":                  "mta-subway.zip"
	"url":                   "https://rrgtfsfeeds.s3.amazonaws.com/gtfs_subway.zip"
	"name":                  "NYC Subway"
	"mode":                  "METRO"
	"region":                "nyc"
	"defaultCity":           "New York, NY"
	"defaultLocode":         "USNYC"
	"tzOffsetMin":           -300
	"codePrefix":            "NY"
	"railOnly":              true
	"mergeTransfers":        true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"locationHint":          "New York, NY · MTA Subway"
	"agencyName":            "Metropolitan Transportation Authority — New York City Transit (MTA Subway)"
	"agencyUrl":             "https://www.mta.info/developers"
	"termsUrl":              "https://www.mta.info/developers/terms-and-conditions"
	"licenseName":           "MTA Data Feeds Terms and Conditions"
	"attributionText":       "Regular GTFS schedule data provided by the Metropolitan Transportation Authority (MTA NYC Transit; excludes temporary weekend/construction reroutes)."
	"requiredDisclaimer":    "WaitGrade is an independent site and is not licensed by, affiliated with, or endorsed by the MTA. Regular GTFS reflects base timetables 'as is' without warranty of accuracy, completeness, or timeliness."
	"hostProvider":          "MTA AWS S3"
	"feedKind":              "gtfs-static-regular"
	"stopMerges": [
		{
			"target": "127"
			"aliases": [
				"725",
				"902",
				"A27",
				"R16",
			]
			"name": "Times Sq–42 St"
		},
		{
			"target": "631"
			"aliases": [
				"723",
				"901",
			]
			"name": "Grand Central–42 St"
		},
		{
			"target": "635"
			"aliases": [
				"L03",
				"R20",
			]
			"name": "14 St–Union Sq"
		},
		{
			"target": "228"
			"aliases": [
				"138",
				"A36",
				"E01",
				"R25",
			]
			"name": "World Trade Center / Chambers St"
		},
		{
			"target": "229"
			"aliases": [
				"418",
				"A38",
				"M22",
			]
			"name": "Fulton St"
		},
		{
			"target": "235"
			"aliases": [
				"D24",
				"R31",
			]
			"name": "Atlantic Av–Barclays Ctr"
		},
		{
			"target": "D17"
			"aliases": [
				"R17"
			]
			"name": "34 St–Herald Sq"
		},
	]
}
