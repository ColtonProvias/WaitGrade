package feeds

feeds: "vta": {
	"id":                    "vta"
	"file":                  "vta.zip"
	"url":                   "https://gtfs.vta.org/gtfs_vta.zip"
	"name":                  "VTA"
	"mode":                  "LRT"
	"region":                "bay-area"
	"defaultCity":           "San Jose, CA"
	"defaultLocode":         "USSJC"
	"tzOffsetMin":           -480
	"codePrefix":            "VT"
	"railOnly":              true
	"frequentBuses": {
		"enabled": true
	}
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"branding": {
		"keyMode": "routeIdLower"
	}
	"agencyName":            "Santa Clara Valley Transportation Authority (VTA)"
	"websiteUrl":            "https://www.vta.org/"
	"agencyUrl":             "https://www.vta.org/about/open-data"
	"termsUrl":              "https://www.vta.org/about/open-data"
	"licenseName":           "VTA Open Data Policy (AS-IT-PL-5240)"
	"attributionText":       "Schedule data provided by Santa Clara Valley Transportation Authority (VTA)."
	"requiredDisclaimer":    "WaitGrade is an independent site and is not affiliated with or endorsed by VTA. Data is provided 'as is' without warranty."
	"hostProvider":          "VTA Open Data (gtfs.vta.org)"
	"publicCommentUrl":      "https://www.vta.org/about/board-and-committees"
	"publicCommentLabel":    "VTA Board & Committees"
	"riderAdvocacyUrl":      "https://www.seamlessbayarea.org/"
	"riderAdvocacyLabel":    "Seamless Bay Area"
	"feedKind":              "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All three VTA Light Rail lines (Blue, Green, Orange) across Silicon Valley plus frequent VTA bus routes (45+ weekday trips/direction or ≤15 min daytime headways)."
		"excludedSummary":  "Infrequent local, peak-only express, and low-frequency Rapid bus routes."
		"excludesLocalBus": false
	}
	"stopCities": {
		"PS_MVTC": "Mountain View, CA"
		"PS_WHIS": "Mountain View, CA"
		"PS_MIDD": "Mountain View, CA"
		"PS_NASA": "Mountain View, CA"
		"PS_MOFF": "Sunnyvale, CA"
		"PS_LOCK": "Sunnyvale, CA"
		"PS_BORR": "Sunnyvale, CA"
		"PS_CRSS": "Sunnyvale, CA"
		"PS_FAIR": "Sunnyvale, CA"
		"PS_VIEN": "Sunnyvale, CA"
		"PS_REAM": "Sunnyvale, CA"
		"PS_OLDI": "Santa Clara, CA"
		"PS_GRAM": "Santa Clara, CA"
		"PS_LICK": "Santa Clara, CA"
		"PS_CHMP": "Santa Clara, CA"
		"PS_MILP": "Milpitas, CA"
		"PS_GRML": "Milpitas, CA"
		"PS_ALDR": "Milpitas, CA"
		"PS_CMBL": "Campbell, CA"
		"PS_WINC": "Campbell, CA"
		"PS_HAML": "Campbell, CA"
	}
}
