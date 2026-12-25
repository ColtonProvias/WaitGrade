package feeds

feeds: "wsf": {
	"id":                    "wsf"
	"file":                  "wsf.zip"
	"url":                   "https://gtfs.sound.obaweb.org/prod/95_gtfs.zip"
	"name":                  "Washington State Ferries"
	"mode":                  "FERRY"
	"region":                "seattle"
	"defaultCity":           "Seattle, WA"
	"defaultLocode":         "USSEA"
	"tzOffsetMin":           -480
	"codePrefix":            "WF"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": false
	"agencyName":            "Washington State Ferries (WSDOT)"
	"websiteUrl":            "https://wsdot.wa.gov/travel/washington-state-ferries"
	"agencyUrl":             "https://www.wsdot.wa.gov/ferries/"
	"termsUrl":              "https://wsdot.wa.gov/about/data-and-information/open-data-portal-terms-use"
	"licenseName":           "WSDOT Open Data Terms of Use"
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
		"1":  "Anacortes, WA"
		"3":  "Bainbridge Island, WA"
		"4":  "Bremerton, WA"
		"5":  "Clinton, WA"
		"8":  "Edmonds, WA"
		"10": "Friday Harbor, WA"
		"11": "Coupeville, WA"
		"12": "Kingston, WA"
		"13": "Lopez Island, WA"
		"14": "Mukilteo, WA"
		"15": "Orcas Island, WA"
		"16": "Tacoma, WA"
		"17": "Port Townsend, WA"
		"18": "Shaw Island, WA"
		"20": "Southworth, WA"
		"21": "Vashon, WA"
		"22": "Vashon, WA"
	}
}
