package feeds

feeds: "caltrain": {
	"agency":                "caltrain"
	"url":                   "https://data.trilliumtransit.com/gtfs/caltrain-ca-us/caltrain-ca-us.zip"
	"name":                  "Caltrain"
	"mode":                  "RAIL"
	"region":                "bay-area"
	"defaultCity":           "San Francisco, CA"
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
	"websiteUrl": "https://www.caltrain.com/"
	"license": {
		"name": "Caltrain Developer License Agreement"
		"url":  "https://www.caltrain.com/developer-resources"
	}
	"attributionText":    "Schedule data provided by Peninsula Corridor Joint Powers Board (Caltrain), hosted via Trillium / Optibus."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by Caltrain or PCJPB. Schedule data is provided under a non-exclusive, limited, revocable license 'as is' without warranty."
	"hostProvider":       "Trillium / Optibus"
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
		"bayshore": "San Francisco, CA"
		"atherton": "Atherton, CA"
	}
}
