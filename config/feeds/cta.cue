package feeds

feeds: "cta": {
	"agency":      "cta"
	"url":         "https://www.transitchicago.com/downloads/sch_data/google_transit.zip"
	"name":        "CTA 'L'"
	"mode":        "METRO"
	"region":      "chicago"
	"defaultCity": "Chicago, IL"
	"tzOffsetMin": -360
	"codePrefix":  "CT"
	"railOnly":    true
	"frequentBuses": {
		"enabled":                   true
		"minWeekdayTripsPerDir":     24
		"maxDaytimeHeadwayMin":      30
		"daytimeStartMin":           420
		"daytimeEndMin":             1140
		"oppositeSidePairMaxMeters": 75
	}
	"mergeTransfers":        true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"branding": {
		"preferLongName": true
	}
	"websiteUrl": "https://www.transitchicago.com/"
	"license": {
		"name": "CTA Developer License Agreement and Terms of Use"
		"url":  "https://www.transitchicago.com/developers/terms/"
	}
	"attributionText":    "Data provided by Chicago Transit Authority."
	"requiredDisclaimer": "WaitGrade is not affiliated with, sponsored by, or endorsed by the Chicago Transit Authority (CTA). Scheduled service data is provided 'as is' without warranty of accuracy or completeness."
	"hostProvider":       "CTA Developer Center (transitchicago.com)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All eight CTA 'L' rapid transit lines (Red, Blue, Brown, Green, Orange, Pink, Purple, Yellow) plus frequent CTA bus routes (24+ weekday trips per direction or ≤ 30 min daytime headways)."
		"excludedSummary":  "Infrequent local, peak-only express, and Owl-only bus routes."
		"excludesLocalBus": false
	}
}
