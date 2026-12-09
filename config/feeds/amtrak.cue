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
	"defaultAllowTransfers": false
	"locationHint":          "National Rail · Amtrak"
	"routeTiers": [
		{
			"slug":    "acela"
			"name":    "Acela"
			"tagline": "Business / First · premium"
			"routeIds": [
				"40751"
			]
			"splitOnMultiAgency": true
		},
		{
			"slug":    "northeast-regional"
			"name":    "Northeast Regional"
			"tagline": "Standard reserved fare"
			"routeIds": [
				"88"
			]
			"splitOnMultiAgency": true
		},
		{
			"slug":    "keystone"
			"name":    "Keystone Service"
			"tagline": "Value regional · Philly-Harrisburg"
			"routeIds": [
				"94"
			]
			"splitOnMultiAgency": true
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
