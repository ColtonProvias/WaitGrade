package feeds

feeds: "wsf": {
	"agency":                "wsf"
	"url":                   "https://gtfs.sound.obaweb.org/prod/95_gtfs.zip"
	"name":                  "Washington State Ferries"
	"mode":                  "FERRY"
	"region":                "seattle"
	"defaultCity":           "Seattle, WA"
	"tzOffsetMin":           -480
	"codePrefix":            "WF"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": false
	"websiteUrl":            "https://wsdot.wa.gov/travel/washington-state-ferries"
	"license": {
		"name": "WSDOT Open Data Terms of Use"
		"url":  "https://wsdot.wa.gov/about/data-and-information/open-data-portal-terms-use"
	}
	"attributionText":    "Schedule data provided by Washington State Ferries (WSDOT)."
	"requiredDisclaimer": "WaitGrade is an independent project and is not affiliated with, sponsored by, or endorsed by Washington State Ferries or WSDOT. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "OneBusAway / Sound Transit"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All Washington State Ferries Puget Sound and San Juan Islands ferry routes."
		"excludedSummary":  "Ferry-only feed; connecting local county buses are excluded."
		"excludesLocalBus": true
	}
	"stopCities": {
		"11": "Coupeville, WA"
		"13": "Lopez Island, WA"
		"15": "Orcas Island, WA"
		"18": "Shaw Island, WA"
	}
}
