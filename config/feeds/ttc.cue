package feeds

feeds: "ttc": {
	"id":            "ttc"
	"file":          "ttc.zip"
	"url":           "https://files.mobilitydatabase.org/mdb-732/latest.zip"
	"name":          "TTC"
	"mode":          "METRO"
	"region":        "toronto"
	"defaultCity":   "Toronto, ON"
	"defaultLocode": "CATOR"
	"tzOffsetMin":   -300
	"codePrefix":    "TT"
	"railOnly":      true
	"frequentBuses": {
		"enabled": true
	}
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"mergeDirectionalStops": true
	"agencyName":            "Toronto Transit Commission (TTC)"
	"websiteUrl":            "https://www.ttc.ca/"
	"agencyUrl":             "https://www.ttc.ca/"
	"termsUrl":              "https://open.toronto.ca/open-data-license/"
	"licenseName":           "Open Government Licence – Toronto"
	"license": {
		"name": "Open Government Licence – Toronto"
		"url":  "https://open.toronto.ca/open-data-license/"
	}
	"attributionText":    "Schedule data provided by Toronto Transit Commission (TTC) via City of Toronto Open Data and Mobility Database."
	"requiredDisclaimer": "WaitGrade is an independent site and is not affiliated with or endorsed by the TTC or City of Toronto. Schedule data contains information licensed under the Open Government Licence – Toronto."
	"hostProvider":       "Mobility Database"
	"publicCommentUrl":   "https://www.ttc.ca/about-the-ttc/the-board/engaging-with-the-ttc-board-and-committees"
	"publicCommentLabel": "TTC Board Deputations & Comments"
	"riderAdvocacyUrl":   "https://www.ttcriders.ca/"
	"riderAdvocacyLabel": "TTCriders"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All TTC subway lines (Lines 1, 2, 4), Toronto streetcar / light rail routes, and frequent TTC bus routes (45+ weekday trips/direction or ≤15 min daytime headways)."
		"excludedSummary":  "Infrequent local, peak-only express, and Blue Night-only bus routes."
		"excludesLocalBus": false
	}
	"stopMerges": [
		{
			"target":  "13815"
			"name":    "Union Station"
			"aliases": ["13816", "10935"]
		},
		{
			"target":  "13863"
			"name":    "Bloor-Yonge Station"
			"aliases": ["13864", "13755", "13756"]
		},
		{
			"target":  "13855"
			"name":    "St George Station"
			"aliases": ["13856", "13857", "13858"]
		},
		{
			"target":  "13851"
			"name":    "Spadina Station"
			"aliases": ["13852", "13853", "13854", "14776", "14816"]
		},
		{
			"target":  "13769"
			"name":    "Dundas West Station"
			"aliases": ["13770", "14665", "14666", "13702"]
		},
		{
			"target":  "13865"
			"name":    "Kennedy Station"
			"aliases": ["14947", "16081", "16082"]
		},
		{
			"target":  "13795"
			"name":    "Eglinton Station"
			"aliases": ["13796", "16073", "16074"]
		},
		{
			"target":  "13831"
			"name":    "Cedarvale Station"
			"aliases": ["13832", "16069", "16070"]
		},
		{
			"target":  "13859"
			"name":    "Sheppard-Yonge Station"
			"aliases": ["13860", "13861", "13862"]
		},
		{
			"target":  "15658"
			"name":    "Finch West Station"
			"aliases": ["15659", "16323", "16324"]
		},
		{
			"target":  "15664"
			"name":    "Downsview Park Station"
			"aliases": ["15665"]
		},
		{
			"target":  "13785"
			"name":    "Kipling Station"
			"aliases": ["14948"]
		},
		{
			"target":  "14111"
			"name":    "Finch Station"
			"aliases": ["14944"]
		},
		{
			"target":  "15662"
			"name":    "Vaughan Metropolitan Centre"
			"aliases": ["15663"]
		},
	]
	"stopCities": {
		"15660": "Vaughan, ON"
		"15661": "Vaughan, ON"
		"15662": "Vaughan, ON"
	}
}
