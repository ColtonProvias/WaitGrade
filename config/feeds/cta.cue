package feeds

feeds: "cta": {
	"id":                    "cta"
	"file":                  "cta.zip"
	"url":                   "https://www.transitchicago.com/downloads/sch_data/google_transit.zip"
	"name":                  "CTA 'L'"
	"mode":                  "METRO"
	"region":                "chicago"
	"defaultCity":           "Chicago, IL"
	"defaultLocode":         "USCHI"
	"tzOffsetMin":           -360
	"codePrefix":            "CT"
	"railOnly":              true
	"frequentBuses": {
		"enabled": true
	}
	"mergeTransfers":        true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"branding": {
		"preferLongName": true
	}
	"agencyName":            "Chicago Transit Authority (CTA)"
	"websiteUrl":            "https://www.transitchicago.com/"
	"agencyUrl":             "https://www.transitchicago.com/developers/"
	"termsUrl":              "https://www.transitchicago.com/developers/terms/"
	"licenseName":           "CTA Developer License Agreement and Terms of Use"
	"attributionText":       "Data provided by Chicago Transit Authority."
	"requiredDisclaimer":    "WaitGrade is not affiliated with, sponsored by, or endorsed by the Chicago Transit Authority (CTA). Scheduled service data is provided 'as is' without warranty of accuracy or completeness."
	"hostProvider":          "CTA Developer Center (transitchicago.com)"
	"publicCommentUrl":      "https://www.transitchicago.com/board/publiccommentprocess/"
	"publicCommentLabel":    "CTA Board Public Comment Process"
	"riderAdvocacyUrl":      "https://www.ctaction.org/"
	"riderAdvocacyLabel":    "Commuters Take Action"
	"feedKind":              "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All eight CTA 'L' rapid transit lines (Red, Blue, Brown, Green, Orange, Pink, Purple, Yellow) plus frequent CTA bus routes (45+ weekday trips/direction or ≤15 min daytime headways)."
		"excludedSummary":  "Infrequent local, peak-only express, and Owl-only bus routes."
		"excludesLocalBus": false
	}
	"stopCities": {
		"40020": "Oak Park, IL"
		"40050": "Evanston, IL"
		"40140": "Skokie, IL"
		"40180": "Oak Park, IL"
		"40270": "Evanston, IL"
		"40390": "Forest Park, IL"
		"40400": "Evanston, IL"
		"40520": "Evanston, IL"
		"40580": "Cicero, IL"
		"40610": "Oak Park, IL"
		"40690": "Evanston, IL"
		"40820": "Rosemont, IL"
		"40840": "Evanston, IL"
		"41050": "Wilmette, IL"
		"41250": "Evanston, IL"
		"41350": "Oak Park, IL"
		"41680": "Skokie, IL"
	}
}
