package feeds

feeds: "stm": {
	"id":            "stm"
	"file":          "stm.zip"
	"url":           "https://www.stm.info/sites/default/files/gtfs/gtfs_stm.zip"
	"name":          "STM"
	"mode":          "METRO"
	"region":        "montreal"
	"defaultCity":   "Montreal, QC"
	"defaultLocode": "CAMTR"
	"tzOffsetMin":   -300
	"codePrefix":    "ST"
	"railOnly":      true
	"frequentBuses": {
		"enabled": true
	}
	"brtRouteIds":           ["439"]
	"brtRouteShortNames":    ["439"]
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"mergeDirectionalStops": true
	"agencyName":            "Société de transport de Montréal (STM)"
	"websiteUrl":            "https://www.stm.info/en"
	"agencyUrl":             "https://www.stm.info/"
	"termsUrl":              "https://www.stm.info/en/about/developers/terms-use"
	"licenseName":           "STM Open Data Terms of Use"
	"license": {
		"name": "STM Open Data Terms of Use"
		"url":  "https://www.stm.info/en/about/developers/terms-use"
	}
	"attributionText":    "Schedule data provided by Société de transport de Montréal (STM)."
	"requiredDisclaimer": "WaitGrade is an independent site and is not affiliated with, sponsored by, or endorsed by the STM. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "STM Open Data"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All four Montreal Metro lines (Green, Orange, Yellow, Blue), Line 439 SRB Pie-IX BRT, and frequent STM bus routes (45+ weekday trips/direction or ≤15 min daytime headways)."
		"excludedSummary":  "Infrequent local, peak-only express, and night-only bus routes."
		"excludesLocalBus": false
	}
	"stopMerges": [
		{
			"target":  "STATION_M158"
			"name":    "Station Pie-IX"
			"aliases": ["53018", "53019"]
		},
	]
	"stopCities": {
		"STATION_M282": "Laval, QC"
		"STATION_M286": "Laval, QC"
		"STATION_M288": "Laval, QC"
		"61274":        "Laval, QC"
		"62008":        "Laval, QC"
		"62047":        "Laval, QC"
		"62048":        "Laval, QC"
		"STATION_M454": "Longueuil, QC"
	}
}
