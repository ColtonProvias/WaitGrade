package feeds

feeds: "bart": {
	"id":                    "bart"
	"file":                  "bart.zip"
	"url":                   "https://www.bart.gov/dev/schedules/google_transit.zip"
	"name":                  "BART"
	"mode":                  "METRO"
	"region":                "bay-area"
	"defaultCity":           "San Francisco, CA"
	"defaultLocode":         "USSFO"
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
	"agencyName":  "San Francisco Bay Area Rapid Transit District (BART)"
	"websiteUrl":  "https://www.bart.gov/"
	"agencyUrl":   "https://www.bart.gov/schedules/developers/gtfs"
	"termsUrl":    "https://www.bart.gov/schedules/developers/developer-license-agreement"
	"licenseName": "BART Developer License Agreement"
	"license": {
		"name": "BART Developer License Agreement"
		"url":  "https://www.bart.gov/schedules/developers/developer-license-agreement"
	}
	"attributionText":    "Schedule data provided by San Francisco Bay Area Rapid Transit District (BART)."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by BART. Data is provided under a non-exclusive, limited, revocable license on an 'as is' basis without warranty."
	"hostProvider":       "BART Developer Portal (bart.gov)"
	"publicCommentUrl":   "https://www.bart.gov/about/bod/contact"
	"publicCommentLabel": "BART Board Public Comment Portal"
	"riderAdvocacyUrl":   "https://www.seamlessbayarea.org/"
	"riderAdvocacyLabel": "Seamless Bay Area"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All BART heavy-rail lines (Red, Orange, Yellow, Green, Blue), eBART Antioch extension, and Oakland Airport Connector."
		"excludedSummary":  "BART bus bridges and connecting county bus agencies."
		"excludesLocalBus": true
	}
	"stopCities": {
		"12TH": "Oakland, CA"
		"19TH": "Oakland, CA"
		"COLS": "Oakland, CA"
		"FTVL": "Oakland, CA"
		"LAKE": "Oakland, CA"
		"MCAR": "Oakland, CA"
		"OAKL": "Oakland, CA"
		"ROCK": "Oakland, CA"
		"WOAK": "Oakland, CA"
		"16TH": "San Francisco, CA"
		"24TH": "San Francisco, CA"
		"BALB": "San Francisco, CA"
		"CIVC": "San Francisco, CA"
		"EMBR": "San Francisco, CA"
		"GLEN": "San Francisco, CA"
		"MONT": "San Francisco, CA"
		"POWL": "San Francisco, CA"
		"SFIA": "San Francisco, CA"
		"ASHB": "Berkeley, CA"
		"DBRK": "Berkeley, CA"
		"NBRK": "Berkeley, CA"
		"DELN": "El Cerrito, CA"
		"PLZA": "El Cerrito, CA"
		"RICH": "Richmond, CA"
		"ORIN": "Orinda, CA"
		"LAFY": "Lafayette, CA"
		"WCRK": "Walnut Creek, CA"
		"PHIL": "Pleasant Hill, CA"
		"CONC": "Concord, CA"
		"NCON": "Concord, CA"
		"PITT": "Pittsburg, CA"
		"PCTR": "Pittsburg, CA"
		"ANTC": "Antioch, CA"
		"SANL": "San Leandro, CA"
		"BAYF": "San Leandro, CA"
		"HAYW": "Hayward, CA"
		"SHAY": "Hayward, CA"
		"UCTY": "Union City, CA"
		"FRMT": "Fremont, CA"
		"WARM": "Fremont, CA"
		"CAST": "Castro Valley, CA"
		"DUBL": "Dublin, CA"
		"WDUB": "Dublin, CA"
		"MLPT": "Milpitas, CA"
		"BERY": "San Jose, CA"
		"DALY": "Daly City, CA"
		"COLM": "Colma, CA"
		"SSAN": "South San Francisco, CA"
		"SBRN": "San Bruno, CA"
		"MLBR": "Millbrae, CA"
	}
}
