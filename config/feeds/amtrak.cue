package feeds

feeds: "amtrak": {
	"id":                    "amtrak"
	"file":                  "amtrak.zip"
	"url":                   "https://content.amtrak.com/content/gtfs/GTFS.zip"
	"name":                  "Amtrak"
	"mode":                  "RAIL"
	"region":                "national"
	"defaultCity":           "United States"
	"defaultLocode":         "USAMR"
	"tzOffsetMin":           -300
	"codePrefix":            ""
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"isMultiTimezone":       true
	"defaultServiceClass":   "intercity"
	"transferClass":         "reserved-intercity"
	"minGuaranteedConnMin":  60
	"stripNameSuffixes": [
		"Amtrak Station",
	]
	"branding": {
		"preferLongName": true
		"defaultColor":   "#005EA5"
		"rules": [
			{
				"match": {
					"longNameContains": "Acela"
				}
				"color": "#0B0D10"
			},
		]
	}
	"agencyName":  "National Railroad Passenger Corporation (Amtrak)"
	"websiteUrl":  "https://www.amtrak.com/"
	"agencyUrl":   "https://www.amtrak.com/"
	"termsUrl":    "https://www.amtrak.com/terms-of-use.html"
	"licenseName": "Amtrak GTFS Schedule Feed"
	"license": {
		"name": "Amtrak GTFS Schedule Feed"
		"url":  "https://www.amtrak.com/terms-of-use.html"
	}
	"attributionText":    "Schedule data published by Amtrak (GTFS Schedule)."
	"requiredDisclaimer": "WaitGrade is an independent project and is not affiliated with, sponsored by, or endorsed by Amtrak. Schedule data is provided as is without warranty."
	"hostProvider":       "Amtrak GTFS (content.amtrak.com)"
	"riderAdvocacyUrl":   "https://www.railpassengers.org/"
	"riderAdvocacyLabel": "Rail Passengers Association"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Amtrak Northeast Corridor (Acela & Northeast Regional), state-supported corridors, and national long-distance rail."
		"excludedSummary":  "Amtrak Thruway connecting motorcoaches and local transit buses."
		"excludesLocalBus": true
	}
	"routeTiers": [
		{
			"slug":    "acela"
			"name":    "Acela"
			"tagline": "Business / First · premium"
			"routeIds": [
				"40751"
			]
			"routeNames": [
				"Acela"
			]
		},
		{
			"slug":    "northeast-regional"
			"name":    "Northeast Regional"
			"tagline": "Standard reserved fare"
			"routeIds": [
				"88"
			]
			"routeNames": [
				"Northeast Regional"
			]
		},
		{
			"slug":    "keystone"
			"name":    "Keystone Service"
			"tagline": "Value regional · Philly-Harrisburg"
			"routeIds": [
				"94"
			]
			"routeNames": [
				"Keystone Service"
			]
		},
	]
	"stopCities": {
		"OKJ": "Oakland, CA"
		"OAC": "Oakland, CA"
		"BKY": "Berkeley, CA"
		"EMY": "Emeryville, CA"
		"RIC": "Richmond, CA"
		"FMT": "Fremont, CA"
		"HAY": "Hayward, CA"
		"SJC": "San Jose, CA"
		"SCC": "Santa Clara, CA"
		"GAC": "Santa Clara, CA"
		"SAC": "Sacramento, CA"
		"LAX": "Los Angeles, CA"
		"SAN": "San Diego, CA"
		"NYP": "New York, NY"
		"NWK": "Newark, NJ"
		"EWR": "Newark, NJ"
		"PHL": "Philadelphia, PA"
		"WAS": "Washington, DC"
		"BOS": "Boston, MA"
		"BBY": "Boston, MA"
		"NHV": "New Haven, CT"
		"STM": "Stamford, CT"
		"TRE": "Trenton, NJ"
		"CHI": "Chicago, IL"
		"MKE": "Milwaukee, WI"
		"STL": "St. Louis, MO"
		"JOL": "Joliet, IL"
		"NPV": "Naperville, IL"
		"BAL": "Baltimore, MD"
		"SEA": "Seattle, WA"
		"PDX": "Portland, OR"
		"DEN": "Denver, CO"
	}
}
