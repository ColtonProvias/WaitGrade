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
	"branding": {
		"shortNameOrder": [
			"1", "2", "3", "4", "5", "6", "7",
			"A", "C", "E", "B", "D", "F", "M",
			"G", "J", "Z", "L", "N", "Q", "R", "W",
			"S", "SI", "SIR",
		]
		"rules": [
			{
				"match": {
					"routeShortNames": ["7", "7X"]
				}
				"key":       "7"
				"shortName": "7"
				"longName":  "Flushing Local / Express"
			},
			{
				"match": {
					"routeShortNames": ["6", "6X"]
				}
				"key":       "6"
				"shortName": "6"
				"longName":  "Lexington Ave Local / Express"
			},
			{
				"match": {
					"routeShortNames": ["F", "FX"]
				}
				"key":       "F"
				"shortName": "F"
				"longName":  "6 Ave Local / Express"
			},
			{
				"match": {
					"routeIds":        ["GS"]
					"routeShortNames": ["GS"]
				}
				"key":       "GS"
				"shortName": "S"
				"longName":  "42 St Shuttle"
			},
			{
				"match": {
					"routeIds":        ["FS"]
					"routeShortNames": ["FS"]
				}
				"key":       "FS"
				"shortName": "S"
				"longName":  "Franklin Av Shuttle"
			},
			{
				"match": {
					"routeIds":        ["H"]
					"routeShortNames": ["H"]
				}
				"key":       "H"
				"shortName": "S"
				"longName":  "Rockaway Park Shuttle"
			},
		]
	}
	"agencyName":    "Metropolitan Transportation Authority — New York City Transit (MTA Subway)"
	"operatorGroup": "MTA"
	"websiteUrl":    "https://www.mta.info/agency/new-york-city-transit"
	"agencyUrl":     "https://www.mta.info/developers"
	"termsUrl":      "https://www.mta.info/developers/terms-and-conditions"
	"licenseName":   "MTA Data Feeds Terms and Conditions"
	"license": {
		"name": "MTA Data Feeds Terms and Conditions"
		"url":  "https://www.mta.info/developers/terms-and-conditions"
	}
	"attributionText":    "Regular GTFS schedule data provided by the Metropolitan Transportation Authority (MTA NYC Transit; excludes temporary weekend/construction reroutes)."
	"requiredDisclaimer": "WaitGrade is an independent site and is not licensed by, affiliated with, or endorsed by the MTA. Regular GTFS reflects base timetables 'as is' without warranty of accuracy, completeness, or timeliness."
	"hostProvider":       "MTA AWS S3"
	"publicCommentUrl":   "https://www.mta.info/transparency/board-and-committee-meetings/how-to-comment"
	"publicCommentLabel": "MTA Board Public Comment"
	"riderAdvocacyUrl":   "https://www.ridersalliance.org/"
	"riderAdvocacyLabel": "Riders Alliance"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All NYC Subway numbered and lettered lines, shuttles, and Staten Island Railway (SIR)."
		"excludedSummary":  "MTA local, Limited, Select Bus Service (SBS), and express bus routes."
		"excludesLocalBus": true
	}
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
