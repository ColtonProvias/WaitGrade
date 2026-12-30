package feeds

feeds: "ac-transit-brt": {
	"agency":      "ac-transit-brt"
	"url":         "https://files.mobilitydatabase.org/mdb-2455/latest.zip"
	"name":        "AC Transit Tempo"
	"mode":        "BRT"
	"region":      "bay-area"
	"defaultCity": "Oakland, CA"
	"tzOffsetMin": -480
	"codePrefix":  "TP"
	"railOnly":    true
	"frequentBuses": {
		"enabled":                   true
		"minWeekdayTripsPerDir":     24
		"maxDaytimeHeadwayMin":      30
		"daytimeStartMin":           420
		"daytimeEndMin":             1140
		"oppositeSidePairMaxMeters": 75
	}
	"brtRouteIds": [
		"1T",
	]
	"brtRouteShortNames": [
		"1T",
	]
	"mergeDirectionalStops": true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://www.actransit.org/tempo"
	"license": {
		"name": "AC Transit Open GTFS Schedule Data"
		"url":  "https://www.actransit.org/terms-of-use"
	}
	"attributionText":    "Line 1T Tempo BRT schedules provided by AC Transit via Mobility Database."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by AC Transit. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "Mobility Database Mirror (AC Transit)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Line 1T Tempo BRT corridor (Downtown Oakland–San Leandro BART) and frequent bus routes (24+ weekday trips per direction or ≤ 30 min daytime headways)."
		"excludedSummary":  "Infrequent local, Transbay, peak-only, and school bus routes."
		"excludesLocalBus": false
	}
	"stopMerges": [
		{
			"target": "2488"
			"aliases": [
				"6172",
			]
			"name": "19th St / Uptown Oakland"
		},
		{
			"target": "6175"
			"aliases": [
				"6176",
			]
			"name": "12th St / City Center"
		},
		{
			"target": "6173"
			"aliases": [
				"6174",
			]
			"name": "14th Street"
		},
		{
			"target": "6178"
			"aliases": [
				"6177",
			]
			"name": "Harrison"
		},
		{
			"target": "6169"
			"aliases": [
				"6170",
			]
			"name": "Madison"
		},
		{
			"target": "6168"
			"aliases": [
				"6167",
			]
			"name": "2nd Avenue"
		},
		{
			"target": "6166"
			"aliases": [
				"6165",
			]
			"name": "5th Avenue"
		},
		{
			"target": "6162"
			"aliases": [
				"6163",
			]
			"name": "10th Avenue"
		},
		{
			"target": "6160"
			"aliases": [
				"6161",
			]
			"name": "14th Avenue"
		},
		{
			"target": "6124"
			"aliases": [
				"6125",
			]
			"name": "Georgia Way"
		},
		{
			"target": "6122"
			"aliases": [
				"6123",
			]
			"name": "San Leandro Civic Center"
		},
		{
			"target": "6120"
			"aliases": [
				"6121",
			]
			"name": "Downtown San Leandro"
		},
	]
}
