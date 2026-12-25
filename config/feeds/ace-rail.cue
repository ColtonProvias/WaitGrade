package feeds

feeds: "ace-rail": {
	"id":                    "ace-rail"
	"file":                  "ace-rail.zip"
	"url":                   "https://files.mobilitydatabase.org/mdb-2684/latest.zip"
	"name":                  "ACE Rail"
	"mode":                  "RAIL"
	"region":                "bay-area"
	"defaultCity":           "San Jose, CA"
	"defaultLocode":         "USSJC"
	"tzOffsetMin":           -480
	"codePrefix":            "AC"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "San Joaquin Regional Rail Commission (Altamont Corridor Express)"
	"websiteUrl":            "https://acerail.com/"
	"agencyUrl":             "https://acerail.com/"
	"termsUrl":              "https://acerail.com/schedules/"
	"licenseName":           "ACE Public GTFS Schedule Data"
	"license": {
		"name": "ACE Public GTFS Schedule Data"
		"url":  "https://acerail.com/schedules/"
	}
	"attributionText":    "Altamont Corridor Express (ACE) commuter rail schedules published by SJRRC via Mobility Database."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by SJRRC or Altamont Corridor Express (ACE). Schedule data is provided 'as is'."
	"hostProvider":       "Mobility Database Mirror (SJRRC)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Altamont Corridor Express commuter rail (Stockton–Tri-Valley–Fremont–San Jose Diridon)."
		"excludedSummary":  "ACE shuttle buses; weekday peak rail only (no weekend service)."
		"excludesLocalBus": true
	}
	"stopCities": {
		"73368": "Fremont, CA"
		"73422": "Santa Clara, CA"
		"73548": "Livermore, CA"
		"73586": "Lathrop, CA"
		"73722": "Santa Clara, CA"
		"73752": "San Jose, CA"
		"73757": "Pleasanton, CA"
		"73758": "Stockton, CA"
		"73827": "Livermore, CA"
		"73872": "Tracy, CA"
	}
}
