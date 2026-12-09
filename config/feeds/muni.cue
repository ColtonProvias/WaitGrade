package feeds

feeds: "muni": {
	"id":            "muni"
	"file":          "muni.zip"
	"url":           "https://data.sf.gov/download/dni7-qpv3/application%2Fzip"
	"name":          "Muni Metro"
	"mode":          "LRT"
	"region":        "bay-area"
	"defaultCity":   "San Francisco, CA"
	"defaultLocode": "USSFO"
	"tzOffsetMin":   -480
	"codePrefix":    "MN"
	"railOnly":      true
	"excludeRouteTypes": [
		"3",
		"5",
	]
	"mergeDirectionalStops": true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"locationHint":          "San Francisco, CA · SFMTA Muni Metro"
	"stopMerges": [
		{
			"target": "7217"
			"aliases": [
				"6992"
			]
			"name": "Embarcadero Metro"
		},
		{
			"target": "5731"
			"aliases": [
				"6994"
			]
			"name": "Montgomery Metro"
		},
		{
			"target": "5417"
			"aliases": [
				"6995"
			]
			"name": "Powell Metro"
		},
		{
			"target": "5727"
			"aliases": [
				"6997"
			]
			"name": "Civic Center Metro"
		},
		{
			"target": "5419"
			"aliases": [
				"6996"
			]
			"name": "Van Ness Metro"
		},
		{
			"target": "5726"
			"aliases": [
				"6998"
			]
			"name": "Church Metro"
		},
		{
			"target": "5728"
			"aliases": [
				"6991"
			]
			"name": "Castro Metro"
		},
		{
			"target": "6739"
			"aliases": [
				"6740",
				"6744",
				"7755",
				"7976",
				"7582",
			]
			"name": "West Portal"
		},
		{
			"target": "7166"
			"aliases": [
				"7397",
				"7235",
				"7405",
				"3163",
				"3164",
				"6695",
			]
			"name": "4th & King (Caltrain)"
		},
	]
}
