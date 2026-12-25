package feeds

feeds: "metra": {
	"id":                    "metra"
	"file":                  "metra.zip"
	"url":                   "https://schedules.metrarail.com/gtfs/schedule.zip"
	"name":                  "Metra"
	"mode":                  "RAIL"
	"region":                "chicago"
	"defaultCity":           "Chicago, IL"
	"defaultLocode":         "USCHI"
	"tzOffsetMin":           -360
	"codePrefix":            "MT"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": false
	"branding": {
		"defaultColor": "#00539B"
	}
	"agencyName":  "Northeast Illinois Regional Commuter Railroad Corporation (Metra)"
	"websiteUrl":  "https://metra.com/"
	"agencyUrl":   "https://metra.com/developers"
	"termsUrl":    "https://metra.com/gtfs-realtime-api-key-request-license-agreement"
	"licenseName": "Metra Developer License Agreement"
	"license": {
		"name": "Metra Developer License Agreement"
		"url":  "https://metra.com/gtfs-realtime-api-key-request-license-agreement"
	}
	"attributionText":    "Schedule data provided by Metra."
	"requiredDisclaimer": "WaitGrade is not sponsored, affiliated, or operated by Metra. Metra schedule data is provided 'as is' without warranty of accuracy, completeness, or timeliness; see last-updated timestamp above."
	"hostProvider":       "Metra GTFS (schedules.metrarail.com)"
	"publicCommentUrl":   "https://metra.com/board-meetings"
	"publicCommentLabel": "Metra Board Meetings & Public Comment"
	"riderAdvocacyUrl":   "https://www.ctaction.org/"
	"riderAdvocacyLabel": "Commuters Take Action"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All 11 Metra commuter rail lines serving Chicago downtown terminals and suburbs."
		"excludedSummary":  "CTA and Pace local/suburban bus routes."
		"excludesLocalBus": true
	}
	"stopCities": {
		"CUS":        "Chicago, IL"
		"OTC":        "Chicago, IL"
		"MILLENNIUM": "Chicago, IL"
		"LSS":        "Chicago, IL"
		"EVANSTON":   "Evanston, IL"
		"NAPERVILLE": "Naperville, IL"
		"JOLIET":     "Joliet, IL"
		"AURORA":     "Aurora, IL"
		"51ST-53RD":  "Chicago, IL"
	}
}
