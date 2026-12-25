package feeds

feeds: "sound-transit": {
	"id":            "sound-transit"
	"file":          "sound-transit.zip"
	"url":           "https://feeds.soundtransit.org/schedule.zip"
	"name":          "Sound Transit"
	"mode":          "LRT"
	"region":        "seattle"
	"defaultCity":   "Seattle, WA"
	"defaultLocode": "USSEA"
	"tzOffsetMin":   -480
	"codePrefix":    "ST"
	"railOnly":      true
	"frequentBuses": {
		"enabled": true
	}
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "Central Puget Sound Regional Transit Authority (Sound Transit)"
	"websiteUrl":            "https://www.soundtransit.org/"
	"agencyUrl":             "https://www.soundtransit.org/"
	"termsUrl":              "https://www.soundtransit.org/help-contacts/business-information/open-transit-data-otd/otd-terms-of-use"
	"licenseName":           "Sound Transit OTD Terms of Use"
	"license": {
		"name": "Sound Transit OTD Terms of Use"
		"url":  "https://www.soundtransit.org/help-contacts/business-information/open-transit-data-otd/otd-terms-of-use"
	}
	"attributionText":    "Transit schedule data provided by permission of Sound Transit."
	"requiredDisclaimer": "WaitGrade is an independent project and is not affiliated with, sponsored by, or endorsed by Sound Transit. Data is provided on an 'as is' basis without warranty."
	"hostProvider":       "Sound Transit OTD"
	"publicCommentUrl":   "https://www.soundtransit.org/get-to-know-us/board-directors/public-comments"
	"publicCommentLabel": "Sound Transit Board Public Comment"
	"riderAdvocacyUrl":   "https://transportationchoices.org/"
	"riderAdvocacyLabel": "Transportation Choices Coalition"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Sound Transit Link light rail (1 Line, 2 Line, T Line), Sounder commuter rail (N Line, S Line), and frequent ST Express bus routes (45+ weekday trips/direction or ≤15 min daytime headways)."
		"excludedSummary":  "Infrequent or peak-only ST Express regional bus routes."
		"excludesLocalBus": false
	}
	"stopCities": {
		"E07":  "Mercer Island, WA"
		"E09":  "Bellevue, WA"
		"E11":  "Bellevue, WA"
		"E15":  "Bellevue, WA"
		"E19":  "Bellevue, WA"
		"E21":  "Bellevue, WA"
		"E23":  "Bellevue, WA"
		"E25":  "Redmond, WA"
		"E27":  "Redmond, WA"
		"E29":  "Redmond, WA"
		"E31":  "Redmond, WA"
		"C35":  "Tukwila, WA"
		"C37":  "SeaTac, WA"
		"S01":  "SeaTac, WA"
		"S03":  "Kent, WA"
		"S05":  "Federal Way, WA"
		"S07":  "Federal Way, WA"
		"N15":  "Shoreline, WA"
		"N17":  "Shoreline, WA"
		"N19":  "Mountlake Terrace, WA"
		"N23":  "Lynnwood, WA"
		"SN02": "Edmonds, WA"
		"SN03": "Mukilteo, WA"
		"SN04": "Everett, WA"
		"SS02": "Tukwila, WA"
		"SS03": "Kent, WA"
		"SS04": "Auburn, WA"
		"SS05": "Sumner, WA"
		"SS06": "Puyallup, WA"
		"SS07": "Tacoma, WA"
		"SS08": "Tacoma, WA"
		"SS09": "Lakewood, WA"
		"T01":  "Tacoma, WA"
		"T03":  "Tacoma, WA"
		"T05":  "Tacoma, WA"
		"T07":  "Tacoma, WA"
		"T09":  "Tacoma, WA"
		"T13":  "Tacoma, WA"
		"T15":  "Tacoma, WA"
		"T17":  "Tacoma, WA"
		"T19":  "Tacoma, WA"
		"T21":  "Tacoma, WA"
		"T23":  "Tacoma, WA"
		"T25":  "Tacoma, WA"
	}
}
