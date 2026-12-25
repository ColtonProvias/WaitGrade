package feeds

feeds: "ctrail-hartford": {
	"id":                    "ctrail-hartford"
	"file":                  "ctrail-hartford.zip"
	"url":                   "https://ctrides.com/hlgtfs.zip"
	"name":                  "CTrail Hartford Line"
	"mode":                  "RAIL"
	"region":                "nyc"
	"defaultCity":           "New Haven, CT"
	"defaultLocode":         "USNHV"
	"tzOffsetMin":           -300
	"codePrefix":            "CH"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "Connecticut Department of Transportation (CTDOT)"
	"websiteUrl":            "https://www.hartfordline.com/"
	"agencyUrl":             "https://www.hartfordline.com/"
	"termsUrl":              "https://ctrides.com/developer-resources/"
	"licenseName":           "CTDOT Open Transit Data"
	"license": {
		"name": "CTDOT Open Transit Data"
		"url":  "https://ctrides.com/developer-resources/"
	}
	"attributionText":    "CTrail Hartford Line commuter rail schedule data provided by the Connecticut Department of Transportation."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by CTDOT or CTrail. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "CTrail / CTrides"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "CTrail Hartford Line commuter trains (New Haven–Hartford–Springfield, MA)."
		"excludedSummary":  "CTtransit local buses, CTfastrak BRT, and Shore Line East."
		"excludesLocalBus": true
	}
	"stopCities": {
		"58": "Berlin, CT"
		"62": "Hartford, CT"
		"64": "Meriden, CT"
		"65": "New Haven, CT"
		"68": "Springfield, MA"
		"69": "New Haven, CT"
		"70": "Wallingford, CT"
		"72": "Windsor, CT"
		"73": "Windsor Locks, CT"
	}
}
