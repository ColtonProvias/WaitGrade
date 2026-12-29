package feeds

feeds: "bart": {
	"agency":                "bart"
	"url":                   "https://www.bart.gov/dev/schedules/google_transit.zip"
	"name":                  "BART"
	"mode":                  "METRO"
	"region":                "bay-area"
	"defaultCity":           "San Francisco, CA"
	"tzOffsetMin":           -480
	"codePrefix":            ""
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"branding": {
		"keyMode":                "shortNameLower"
		"stripShortNameSuffixes": ["-N", "-S"]
		"shortNameSuffix":        " Line"
		"defaultLongName":        "BART"
		"rules": [
			{
				"match": {
					"routeShortNames": ["Grey", "Grey-N", "Grey-S"]
				}
				"key":       "grey"
				"shortName": "OAK Connector"
				"longName":  "BART"
			},
		]
	}
	"websiteUrl": "https://www.bart.gov/"
	"license": {
		"name": "BART Developer License Agreement"
		"url":  "https://www.bart.gov/schedules/developers/developer-license-agreement"
	}
	"attributionText":    "Schedule data provided by San Francisco Bay Area Rapid Transit District (BART)."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by BART. Data is provided under a non-exclusive, limited, revocable license on an 'as is' basis without warranty."
	"hostProvider":       "BART Developer Portal (bart.gov)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All BART heavy-rail lines (Red, Orange, Yellow, Green, Blue), eBART Antioch extension, and Oakland Airport Connector."
		"excludedSummary":  "BART bus bridges and connecting county bus agencies."
		"excludesLocalBus": true
	}
	"stopCities": {
		"SFIA": "San Francisco, CA"
		"PHIL": "Pleasant Hill, CA"
		"PITT": "Pittsburg, CA"
		"BAYF": "San Leandro, CA"
		"DUBL": "Dublin, CA"
		"WDUB": "Dublin, CA"
		"COLM": "Colma, CA"
	}
}
