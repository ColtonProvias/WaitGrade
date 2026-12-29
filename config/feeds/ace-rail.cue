package feeds

feeds: "ace-rail": {
	"agency":                "ace-rail"
	"url":                   "https://files.mobilitydatabase.org/mdb-2684/latest.zip"
	"name":                  "ACE Rail"
	"mode":                  "RAIL"
	"region":                "bay-area"
	"defaultCity":           "San Jose, CA"
	"tzOffsetMin":           -480
	"codePrefix":            "AC"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://acerail.com/"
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
}
