package feeds

feeds: "vta": {
	"agency":      "vta"
	"url":         "https://gtfs.vta.org/gtfs_vta.zip"
	"name":        "VTA"
	"mode":        "LRT"
	"region":      "bay-area"
	"defaultCity": "San Jose, CA"
	"tzOffsetMin": -480
	"codePrefix":  "VT"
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
		"500",
		"522",
		"523",
		"568",
	]
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"branding": {
		"keyMode": "routeIdLower"
	}
	"websiteUrl": "https://www.vta.org/"
	"license": {
		"name": "VTA Open Data Policy (AS-IT-PL-5240)"
		"url":  "https://www.vta.org/about/open-data"
	}
	"attributionText":    "Schedule data provided by Santa Clara Valley Transportation Authority (VTA)."
	"requiredDisclaimer": "WaitGrade is an independent site and is not affiliated with or endorsed by VTA. Data is provided 'as is' without warranty."
	"hostProvider":       "VTA Open Data (gtfs.vta.org)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All three VTA Light Rail lines (Blue, Green, Orange), Rapid bus routes (500, 522, 523, 568), and frequent VTA bus routes (24+ weekday trips per direction or ≤ 30 min daytime headways)."
		"excludedSummary":  "Infrequent local and peak-only express bus routes."
		"excludesLocalBus": false
	}
	"stopCities": {
		"PS_NASA": "Mountain View, CA"
		"PS_CHMP": "Santa Clara, CA"
	}
	"stopMerges": [
		{
			"target": "864"
			"aliases": [
				"1338",
				"2190",
			]
			"name": "Sunnyvale Transit Center"
		},
	]
}
