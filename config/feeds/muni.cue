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
	"frequentBuses": {
		"enabled": true
	}
	"excludeRouteTypes": [
		"5",
	]
	"brtRouteIds": [
		"49",
	]
	"brtRouteShortNames": [
		"49",
	]
	"mergeDirectionalStops": true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"directionalSlashTokens": [
		"Bayview",
		"Caltrain",
		"Balboa Park",
	]
	"branding": {
		"titleCaseLongName": true
	}
	"agencyName":  "San Francisco Municipal Transportation Agency (SFMTA)"
	"websiteUrl":  "https://www.sfmta.com/muni-transit"
	"agencyUrl":   "https://www.sfmta.com/reports/gtfs-transit-data"
	"termsUrl":    "https://www.sfmta.com/reports/gtfs-transit-data"
	"licenseName": "SFMTA Transit Data License Agreement"
	"license": {
		"name": "SFMTA Transit Data License Agreement"
		"url":  "https://www.sfmta.com/reports/gtfs-transit-data"
	}
	"attributionText":    "Reproduced with permission granted by the City and County of San Francisco (SFMTA Muni Metro)."
	"requiredDisclaimer": "Reproduced with permission granted by the City and County of San Francisco. The information has been provided by means of a nonexclusive, limited, and revocable license granted by the City and County of San Francisco. The City and County of San Francisco does not guarantee the accuracy, adequacy, completeness or usefulness of any information. The City and County of San Francisco provides this information 'as is,' without warranty of any kind."
	"hostProvider":       "DataSF (data.sf.gov)"
	"publicCommentUrl":   "https://www.sfmta.com/people/contact-board"
	"publicCommentLabel": "SFMTA Board of Directors Contact"
	"riderAdvocacyUrl":   "https://www.seamlessbayarea.org/"
	"riderAdvocacyLabel": "Seamless Bay Area"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Muni Metro light rail (J, K, L, M, N, T), F Market & Wharves historic streetcar, 49 Van Ness BRT, and frequent bus/trolleybus routes (45+ weekday trips/direction or ≤15 min daytime headways)."
		"excludedSummary":  "Infrequent or peak-only bus and trolleybus routes, and Cable Cars (GTFS route_type 5)."
		"excludesLocalBus": false
	}
	"stopMerges": [
		{
			"target": "7217"
			"aliases": [
				"6992",
			]
			"name": "Embarcadero Metro"
		},
		{
			"target": "5731"
			"aliases": [
				"6994",
			]
			"name": "Montgomery Metro"
		},
		{
			"target": "5417"
			"aliases": [
				"6995",
			]
			"name": "Powell Metro"
		},
		{
			"target": "5727"
			"aliases": [
				"6997",
			]
			"name": "Civic Center Metro"
		},
		{
			"target": "5419"
			"aliases": [
				"6996",
				"8088",
				"8105",
			]
			"name": "Van Ness Metro & BRT"
		},
		{
			"target": "5551"
			"aliases": [
				"5552",
			]
			"name": "16th St & Mission"
		},
		{
			"target": "5565"
			"aliases": [
				"5566",
			]
			"name": "24th St & Mission"
		},
		{
			"target": "5726"
			"aliases": [
				"6998",
			]
			"name": "Church Metro"
		},
		{
			"target": "5728"
			"aliases": [
				"6991",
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
