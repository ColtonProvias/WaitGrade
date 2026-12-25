package feeds

feeds: "lirr": {
	"id":                    "lirr"
	"file":                  "lirr.zip"
	"url":                   "https://rrgtfsfeeds.s3.amazonaws.com/gtfslirr.zip"
	"name":                  "LIRR"
	"mode":                  "RAIL"
	"region":                "nyc"
	"defaultCity":           "New York, NY"
	"defaultLocode":         "USNYC"
	"tzOffsetMin":           -300
	"codePrefix":            "LI"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"branding": {
		"preferLongName":        true
		"stripLongNameSuffixes": [" Branch"]
		"defaultColor":          "#0039A6"
	}
	"agencyName":    "Metropolitan Transportation Authority — Long Island Rail Road (MTA LIRR)"
	"operatorGroup": "MTA"
	"websiteUrl":    "https://www.mta.info/agency/long-island-rail-road"
	"agencyUrl":     "https://www.mta.info/developers"
	"termsUrl":      "https://www.mta.info/developers/terms-and-conditions"
	"licenseName":   "MTA Data Feeds Terms and Conditions"
	"license": {
		"name": "MTA Data Feeds Terms and Conditions"
		"url":  "https://www.mta.info/developers/terms-and-conditions"
	}
	"attributionText":    "Schedule data provided by the Metropolitan Transportation Authority (MTA LIRR), including short-term service adjustments."
	"requiredDisclaimer": "WaitGrade is an independent site and is not licensed by, affiliated with, or endorsed by the MTA. Schedule data is provided 'as is' without warranty of accuracy, completeness, or timeliness."
	"hostProvider":       "MTA AWS S3"
	"publicCommentUrl":   "https://www.mta.info/transparency/board-and-committee-meetings/how-to-comment"
	"publicCommentLabel": "MTA Board Public Comment"
	"riderAdvocacyUrl":   "https://www.ridersalliance.org/"
	"riderAdvocacyLabel": "Riders Alliance"
	"feedKind":           "gtfs-static-supplemented"
	"coverage": {
		"includedSummary":  "All Long Island Rail Road branches serving Penn Station, Grand Central Madison, Atlantic Terminal, and Long Island."
		"excludedSummary":  "NICE Bus, Suffolk County Transit, and MTA local bus routes."
		"excludesLocalBus": true
	}
	"stopCities": {
		"70":  "New York, NY"
		"102": "New York, NY"
		"107": "New York, NY"
		"114": "New York, NY"
		"120": "New York, NY"
		"159": "New York, NY"
		"214": "New York, NY"
		"237": "New York, NY"
		"241": "New York, NY"
		"349": "New York, NY"
	}
}
