package feeds

feeds: "community-transit-swift": {
	"id":            "community-transit-swift"
	"file":          "community-transit-swift.zip"
	"url":           "https://www.communitytransit.org/docs/default-source/open-data/gtfs/current.zip"
	"name":          "Community Transit Swift"
	"mode":          "BRT"
	"region":        "seattle"
	"defaultCity":   "Everett, WA"
	"defaultLocode": "USPAE"
	"tzOffsetMin":   -480
	"codePrefix":    "CS"
	"railOnly":      true
	"frequentBuses": {
		"enabled": true
	}
	"brtRouteIds":           ["701", "702", "703"]
	"brtRouteShortNames":    ["Swift Blue", "Swift Green", "Swift Orange"]
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"mergeDirectionalStops": true
	"agencyName":            "Community Transit"
	"websiteUrl":            "https://www.communitytransit.org/swift"
	"agencyUrl":             "https://www.communitytransit.org/"
	"termsUrl":              "https://www.communitytransit.org/open-data"
	"licenseName":           "Community Transit Open Data"
	"license": {
		"name": "Community Transit Open Data"
		"url":  "https://www.communitytransit.org/open-data"
	}
	"attributionText":    "Schedule data provided by Community Transit Open Data (Swift BRT)."
	"requiredDisclaimer": "WaitGrade is an independent site and is not affiliated with or endorsed by Community Transit. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "Community Transit Open Data"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Community Transit Swift Blue, Swift Green, and Swift Orange BRT lines plus frequent bus routes (45+ weekday trips/direction or ≤15 min daytime headways)."
		"excludedSummary":  "Infrequent local, commuter, and peak-only Double Tall bus routes."
		"excludesLocalBus": false
	}
	"stopCities": {
		"185i5":  "Shoreline, WA"
		"avtc":   "Shoreline, WA"
		"2747":   "Edmonds, WA"
		"2748":   "Edmonds, WA"
		"2753":   "Edmonds, WA"
		"2754":   "Edmonds, WA"
		"lccst":  "Lynnwood, WA"
		"edmcol": "Lynnwood, WA"
		"awypr":  "Lynnwood, WA"
		"scrpr":  "Lynnwood, WA"
		"2737":   "Lynnwood, WA"
		"2760":   "Lynnwood, WA"
		"2761":   "Lynnwood, WA"
		"2764":   "Lynnwood, WA"
		"2767":   "Lynnwood, WA"
		"2770":   "Lynnwood, WA"
		"2777":   "Lynnwood, WA"
		"2778":   "Lynnwood, WA"
		"3225":   "Lynnwood, WA"
		"3228":   "Lynnwood, WA"
		"3229":   "Lynnwood, WA"
		"3233":   "Lynnwood, WA"
		"3234":   "Lynnwood, WA"
		"3237":   "Lynnwood, WA"
		"3238":   "Lynnwood, WA"
		"3242":   "Lynnwood, WA"
		"3246":   "Lynnwood, WA"
		"3247":   "Lynnwood, WA"
		"mcppr":  "Mill Creek, WA"
		"3027":   "Mill Creek, WA"
		"3028":   "Mill Creek, WA"
		"3029":   "Mill Creek, WA"
		"3046":   "Mill Creek, WA"
		"3047":   "Mill Creek, WA"
		"3048":   "Mill Creek, WA"
		"3236":   "Mill Creek, WA"
		"cpkpr":  "Bothell, WA"
		"3030":   "Bothell, WA"
		"3031":   "Bothell, WA"
		"3032":   "Bothell, WA"
		"3033":   "Bothell, WA"
		"3049":   "Bothell, WA"
		"3050":   "Bothell, WA"
		"3051":   "Bothell, WA"
	}
}
