package feeds

feeds: "lametro-brt": {
	"id":            "lametro-brt"
	"file":          "lametro-brt.zip"
	"url":           "https://gitlab.com/LACMTA/gtfs_bus/raw/master/gtfs_bus.zip"
	"name":          "LA Metro BRT"
	"mode":          "BRT"
	"region":        "los-angeles"
	"defaultCity":   "Los Angeles, CA"
	"defaultLocode": "USLAX"
	"tzOffsetMin":   -480
	"codePrefix":    "LB"
	"railOnly":      true
	"frequentBuses": {
		"enabled": true
	}
	"brtRouteIdPrefixes": [
		"901-",
		"910-",
	]
	"brtRouteShortNames": [
		"G Line",
		"J Line",
		"901",
		"910",
		"950",
	]
	"mergeDirectionalStops": true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "Los Angeles County Metropolitan Transportation Authority (LA Metro)"
	"operatorGroup":         "LA Metro"
	"websiteUrl":            "https://www.metro.net/"
	"agencyUrl":             "https://developer.metro.net/"
	"termsUrl":              "https://developer.metro.net/terms-of-use/"
	"licenseName":           "LA Metro Open Data Agreement"
	"license": {
		"name": "LA Metro Open Data Agreement"
		"url":  "https://developer.metro.net/terms-of-use/"
	}
	"attributionText":    "Metro G Line (Orange) and J Line (Silver) BRT schedule data provided by LA Metro."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by LA Metro (LACMTA). Schedule data is provided 'as is' without warranty."
	"hostProvider":       "LA Metro GitLab (gitlab.com/LACMTA)"
	"publicCommentUrl":   "https://boardagendas.metro.net/contact/"
	"publicCommentLabel": "LA Metro Board Public Comment"
	"riderAdvocacyUrl":   "https://www.movela.org/our_successes"
	"riderAdvocacyLabel": "Move LA"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "LA Metro G Line (Orange busway), J Line (Silver Transitway) BRT corridors, and frequent bus routes (45+ weekday trips/direction or ≤15 min daytime headways)."
		"excludedSummary":  "Infrequent local, peak-only express, and low-frequency Rapid bus routes."
		"excludesLocalBus": false
	}
	"stopMerges": [
		{
			"target": "3300"
			"aliases": [
				"3301",
			]
			"name": "Union Station Patsaouras Bus Plaza"
		},
		{
			"target": "3674"
			"aliases": [
				"65300042",
			]
			"name": "7th St / Metro Center BRT"
		},
		{
			"target": "10855"
			"aliases": [
				"2324",
			]
			"name": "Harbor Freeway BRT Station"
		},
		{
			"target": "10848"
			"aliases": [
				"2315",
			]
			"name": "37th St / USC BRT Station"
		},
		{
			"target": "10853"
			"aliases": [
				"2320",
			]
			"name": "Manchester BRT Station"
		},
		{
			"target": "10994"
			"aliases": [
				"2322",
			]
			"name": "Slauson BRT Station"
		},
		{
			"target": "10846"
			"aliases": [
				"2321",
			]
			"name": "Rosecrans BRT Station"
		},
		{
			"target": "15415"
			"aliases": [
				"15416",
			]
			"name": "Reseda BRT Station"
		},
		{
			"target": "6139"
			"aliases": [
				"6140",
			]
			"name": "Sepulveda BRT Station"
		},
		{
			"target": "15328"
			"aliases": [
				"4193",
			]
			"name": "Van Nuys BRT Station"
		},
	]
	"stopCities": {
		"15328": "Van Nuys, CA"
		"15568": "Chatsworth, CA"
		"30019": "El Monte, CA"
	}
}
