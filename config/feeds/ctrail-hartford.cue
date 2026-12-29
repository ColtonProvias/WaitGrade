package feeds

feeds: "ctrail-hartford": {
	"agency":                "ctrail-hartford"
	"url":                   "https://ctrides.com/hlgtfs.zip"
	"name":                  "CTrail Hartford Line"
	"mode":                  "RAIL"
	"region":                "nyc"
	"defaultCity":           "New Haven, CT"
	"tzOffsetMin":           -300
	"codePrefix":            "CH"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://www.hartfordline.com/"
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
		"70": "Wallingford, CT"
	}
}
