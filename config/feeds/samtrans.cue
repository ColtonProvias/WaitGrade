package feeds

feeds: "samtrans": {
	"agency":      "samtrans"
	"url":         "https://files.mobilitydatabase.org/mdb-2708/latest.zip"
	"name":        "SamTrans"
	"mode":        "BUS"
	"region":      "bay-area"
	"defaultCity": "San Carlos, CA"
	"tzOffsetMin": -480
	"codePrefix":  "SMT"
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
	"websiteUrl":            "https://www.samtrans.com/"
	"license": {
		"name": "SamTrans Developer License Agreement"
		"url":  "https://www.samtrans.com/developer"
	}
	"attributionText":    "Schedule data provided by San Mateo County Transit District (SamTrans) via Mobility Database."
	"requiredDisclaimer": "WaitGrade is an independent site and is not affiliated with or endorsed by SamTrans. Data is provided 'as is' without warranty."
	"hostProvider":       "Mobility Database (mdb-2708)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Frequent SamTrans bus routes across San Mateo County and northern Santa Clara County (at least 24 weekday trips per direction or daytime headways of 30 min or better)."
		"excludedSummary":  "School-tripper, peak-only express, and infrequent local bus routes."
		"excludesLocalBus": false
	}
}
