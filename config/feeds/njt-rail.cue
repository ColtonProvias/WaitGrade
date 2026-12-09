package feeds

feeds: "njt-rail": {
	"id":                    "njt-rail"
	"file":                  "njt-rail.zip"
	"url":                   "https://www.njtransit.com/rail_data.zip"
	"name":                  "NJ Transit Rail"
	"mode":                  "RAIL"
	"region":                "nyc"
	"defaultCity":           "New Jersey"
	"defaultLocode":         "USNYC"
	"tzOffsetMin":           -300
	"codePrefix":            "NJ"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"locationHint":          "New York & New Jersey · NJ Transit"
	"stopMerges": [
		{
			"target": "38174"
			"aliases": [
				"38187"
			]
			"name": "Secaucus Junction"
		},
		{
			"target": "63"
			"aliases": [
				"39348"
			]
			"name": "Hoboken Terminal"
		},
		{
			"target": "148"
			"aliases": [
				"38291"
			]
			"name": "Trenton Transit Center"
		},
	]
	"stopCities": {
		"1":     "Philadelphia, PA"
		"63":    "Hoboken, NJ"
		"105":   "New York, NY"
		"107":   "Newark, NJ"
		"148":   "Trenton, NJ"
		"37953": "Newark, NJ"
	}
}
