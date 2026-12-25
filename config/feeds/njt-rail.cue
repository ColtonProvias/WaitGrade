package feeds

feeds: "njt-rail": {
	"id":                    "njt-rail"
	"file":                  "njt-rail.zip"
	"url":                   "https://www.njtransit.com/rail_data.zip"
	"name":                  "NJ Transit Rail"
	"mode":                  "RAIL"
	"region":                "nyc"
	"defaultCity":           "Newark, NJ"
	"defaultLocode":         "USNWK"
	"tzOffsetMin":           -300
	"codePrefix":            "NJ"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"branding": {
		"keyMode":      "longNameLower"
		"defaultColor": "#005EA5"
		"rules": [
			{
				"match": {
					"routeShortNames": ["NJCLL"]
				}
				"shortName": "NJCL"
			},
			{
				"match": {
					"routeShortNames": ["BNTNM"]
				}
				"shortName": "BNTN"
			},
			{
				"match": {
					"routeShortNames": ["NEC"]
				}
				"color": "#CE2029"
			},
			{
				"match": {
					"routeShortNames": ["MNE", "MNEG"]
				}
				"color": "#007A3D"
			},
		]
	}
	"agencyName":  "NJ Transit Corporation (NJ Transit Rail)"
	"websiteUrl":  "https://www.njtransit.com/"
	"agencyUrl":   "https://developer.njtransit.com/"
	"termsUrl":    "https://developer.njtransit.com/terms/"
	"licenseName": "NJ Transit Developer Terms and Conditions"
	"license": {
		"name": "NJ Transit Developer Terms and Conditions"
		"url":  "https://developer.njtransit.com/terms/"
	}
	"attributionText":    "Schedule data provided by NJ Transit Corporation (includes West-of-Hudson Port Jervis and Pascack Valley rail lines)."
	"requiredDisclaimer": "WaitGrade is not licensed by, affiliated with, or endorsed by NJ Transit. Schedule data is provided 'as is' without warranty of accuracy, completeness, or timeliness."
	"hostProvider":       "NJ Transit GTFS (njtransit.com)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All NJ Transit commuter rail lines plus Hudson-Bergen, Newark, and River LINE light rail."
		"excludedSummary":  "All NJ Transit interstate and local bus routes."
		"excludesLocalBus": true
	}
	"stopMerges": [
		{
			"target": "38174"
			"aliases": [
				"38187"
			]
			"name": "Secaucus Junction"
		},
		{
			"target": "63"
			"aliases": [
				"39348"
			]
			"name": "Hoboken Terminal"
		},
		{
			"target": "148"
			"aliases": [
				"38291"
			]
			"name": "Trenton Transit Center"
		},
	]
	"stopCities": {
		"1":     "Philadelphia, PA"
		"63":    "Hoboken, NJ"
		"105":   "New York, NY"
		"107":   "Newark, NJ"
		"148":   "Trenton, NJ"
		"37953": "Newark, NJ"
	}
}
