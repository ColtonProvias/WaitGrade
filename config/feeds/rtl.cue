package feeds

feeds: "rtl": {
	"agency":      "rtl"
	"url":         "https://files.mobilitydatabase.org/mdb-751/latest.zip"
	"name":        "RTL"
	"mode":        "BUS"
	"region":      "montreal"
	"defaultCity": "Longueuil, QC"
	"tzOffsetMin": -300
	"codePrefix":  "RTL"
	"railOnly":    true
	"frequentBuses": {
		"enabled":                   true
		"maxDaytimeHeadwayMin":      30
		"minWeekdayTripsPerDir":     24
		"daytimeStartMin":           420
		"daytimeEndMin":             1140
		"oppositeSidePairMaxMeters": 75
	}
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://www.rtl-longueuil.qc.ca/"
	"license": {
		"name": "RTL GTFS Data Terms of Use"
		"url":  "https://www.rtl-longueuil.qc.ca/liens-utiles/a-propos"
	}
	"attributionText":    "Schedule data provided by Réseau de transport de Longueuil (RTL) via Mobility Database."
	"requiredDisclaimer": "WaitGrade is an independent site and is not affiliated with, sponsored by, or endorsed by the RTL. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "Mobility Database (mdb-751)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Frequent Réseau de transport de Longueuil (RTL) bus routes on the South Shore (at least 24 weekday trips per direction or daytime headways of 30 min or better)."
		"excludedSummary":  "Infrequent local, peak-only express, and school routes."
		"excludesLocalBus": false
	}
}
