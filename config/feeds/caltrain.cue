package feeds

feeds: "caltrain": {
	"id":                    "caltrain"
	"file":                  "caltrain.zip"
	"url":                   "https://data.trilliumtransit.com/gtfs/caltrain-ca-us/caltrain-ca-us.zip"
	"name":                  "Caltrain"
	"mode":                  "RAIL"
	"region":                "bay-area"
	"defaultCity":           "San Francisco, CA"
	"defaultLocode":         "USSFO"
	"tzOffsetMin":           -480
	"codePrefix":            "CT"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": false
	"stripNameSuffixes": [
		"Caltrain Station",
	]
	"branding": {
		"collapseKey":      "mainline"
		"defaultShortName": "Caltrain"
		"defaultLongName":  "Mainline"
		"defaultColor":     "#CE2029"
	}
	"agencyName":  "Peninsula Corridor Joint Powers Board (Caltrain)"
	"websiteUrl":  "https://www.caltrain.com/"
	"agencyUrl":   "https://www.caltrain.com/developer-resources"
	"termsUrl":    "https://www.caltrain.com/developer-resources"
	"licenseName": "Caltrain Developer License Agreement"
	"license": {
		"name": "Caltrain Developer License Agreement"
		"url":  "https://www.caltrain.com/developer-resources"
	}
	"attributionText":    "Schedule data provided by Peninsula Corridor Joint Powers Board (Caltrain), hosted via Trillium / Optibus."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by Caltrain or PCJPB. Schedule data is provided under a non-exclusive, limited, revocable license 'as is' without warranty."
	"hostProvider":       "Trillium / Optibus"
	"publicCommentUrl":   "https://www.caltrain.com/board-of-directors/meetings"
	"publicCommentLabel": "Caltrain Board Public Comment"
	"riderAdvocacyUrl":   "https://www.seamlessbayarea.org/"
	"riderAdvocacyLabel": "Seamless Bay Area"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All Caltrain Local, Limited, Express, and South County rail service (San Francisco–San Jose–Gilroy)."
		"excludedSummary":  "Bus bridges and connecting Peninsula/Silicon Valley local bus routes."
		"excludesLocalBus": true
	}
	"routeTiers": [
		{
			"slug":    "express"
			"name":    "Express"
			"tagline": "Peak limited-stop service"
			"routeIds": [
				"77122"
			]
			"routeNames": [
				"Express"
			]
		},
		{
			"slug":    "limited"
			"name":    "Limited"
			"tagline": "Skip-stop commuter & base"
			"routeIds": [
				"77121"
			]
			"routeNames": [
				"Limited"
			]
		},
		{
			"slug":    "local"
			"name":    "Local"
			"tagline": "All-stops electrified service"
			"routeIds": [
				"77119",
				"77120",
			]
			"routeNames": [
				"Local"
			]
		},
		{
			"slug":    "south-county"
			"name":    "South County"
			"tagline": "San Jose – Gilroy connector"
			"routeIds": [
				"77123"
			]
			"routeNames": [
				"South County"
			]
		},
	]
	"stopCities": {
		"san_francisco":  "San Francisco, CA"
		"22nd_street":    "San Francisco, CA"
		"bayshore":       "San Francisco, CA"
		"south_sf":       "South San Francisco, CA"
		"san_bruno":      "San Bruno, CA"
		"place_MLBR":     "Millbrae, CA"
		"broadway":       "Burlingame, CA"
		"burlingame":     "Burlingame, CA"
		"san_mateo":      "San Mateo, CA"
		"hayward_park":   "San Mateo, CA"
		"hillsdale":      "San Mateo, CA"
		"belmont":        "Belmont, CA"
		"san_carlos":     "San Carlos, CA"
		"redwood_city":   "Redwood City, CA"
		"atherton":       "Atherton, CA"
		"menlo_park":     "Menlo Park, CA"
		"palo_alto":      "Palo Alto, CA"
		"california_ave": "Palo Alto, CA"
		"san_antonio":    "Mountain View, CA"
		"mountain_view":  "Mountain View, CA"
		"sunnyvale":      "Sunnyvale, CA"
		"lawrence":       "Sunnyvale, CA"
		"santa_clara":    "Santa Clara, CA"
		"college_park":   "San Jose, CA"
		"sj_diridon":     "San Jose, CA"
		"tamien":         "San Jose, CA"
		"capitol":        "San Jose, CA"
		"blossom_hill":   "San Jose, CA"
		"morgan_hill":    "Morgan Hill, CA"
		"san_martin":     "San Martin, CA"
		"gilroy":         "Gilroy, CA"
	}
}
