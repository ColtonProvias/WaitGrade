package feeds

feeds: "community-transit-swift": {
	"agency":      "community-transit-swift"
	"url":         "https://www.communitytransit.org/docs/default-source/open-data/gtfs/current.zip"
	"name":        "Community Transit Swift"
	"mode":        "BRT"
	"region":      "seattle"
	"defaultCity": "Everett, WA"
	"tzOffsetMin": -480
	"codePrefix":  "CS"
	"railOnly":    true
	"frequentBuses": {
		"enabled":                   true
		"minWeekdayTripsPerDir":     24
		"maxDaytimeHeadwayMin":      30
		"daytimeStartMin":           420
		"daytimeEndMin":             1140
		"oppositeSidePairMaxMeters": 75
	}
	"brtRouteIds":           ["701", "702", "703"]
	"brtRouteShortNames":    ["Swift Blue", "Swift Green", "Swift Orange"]
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"mergeDirectionalStops": true
	"websiteUrl":            "https://www.communitytransit.org/swift"
	"license": {
		"name": "Community Transit Open Data"
		"url":  "https://www.communitytransit.org/open-data"
	}
	"attributionText":    "Schedule data provided by Community Transit Open Data (Swift BRT)."
	"requiredDisclaimer": "WaitGrade is an independent site and is not affiliated with or endorsed by Community Transit. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "Community Transit Open Data"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Community Transit Swift Blue, Swift Green, and Swift Orange BRT lines plus frequent bus routes (24+ weekday trips per direction or ≤ 30 min daytime headways)."
		"excludedSummary":  "Infrequent local, commuter, and peak-only Double Tall bus routes."
		"excludesLocalBus": false
	}
	"stopCities": {
		"2748":  "Edmonds, WA"
		"2753":  "Edmonds, WA"
		"awypr": "Lynnwood, WA"
		"scrpr": "Lynnwood, WA"
		"2777":  "Lynnwood, WA"
		"2778":  "Lynnwood, WA"
		"3233":  "Lynnwood, WA"
		"3234":  "Lynnwood, WA"
		"3237":  "Lynnwood, WA"
		"3238":  "Lynnwood, WA"
		"3242":  "Lynnwood, WA"
		"3246":  "Lynnwood, WA"
		"mcppr": "Mill Creek, WA"
		"3046":  "Mill Creek, WA"
		"3047":  "Mill Creek, WA"
		"3048":  "Mill Creek, WA"
		"3030":  "Bothell, WA"
		"3031":  "Bothell, WA"
		"3032":  "Bothell, WA"
		"3049":  "Bothell, WA"
		"3050":  "Bothell, WA"
		"3051":  "Bothell, WA"
	}
}
