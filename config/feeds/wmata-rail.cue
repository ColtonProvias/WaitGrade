package feeds

feeds: "wmata-rail": {
	"id":                    "wmata-rail"
	"file":                  "wmata-rail.zip"
	"url":                   "https://files.mobilitydatabase.org/mdb-1847/latest.zip"
	"name":                  "WMATA Metrorail"
	"mode":                  "METRO"
	"region":                "dc-baltimore"
	"defaultCity":           "Washington, DC"
	"defaultLocode":         "USWAS"
	"tzOffsetMin":           -300
	"codePrefix":            "WM"
	"railOnly":              true
	"mergeTransfers":        true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "Washington Metropolitan Area Transit Authority (WMATA)"
	"websiteUrl":            "https://www.wmata.com/"
	"agencyUrl":             "https://developer.wmata.com/"
	"termsUrl":              "https://developer.wmata.com/license"
	"licenseName":           "WMATA Developer API License Terms (via Mobility Database)"
	"license": {
		"name": "WMATA Developer API License Terms (via Mobility Database)"
		"url":  "https://developer.wmata.com/license"
	}
	"attributionText":    "Metrorail schedule data provided by WMATA via Mobility Database."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by WMATA. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "Mobility Database Mirror (WMATA)"
	"publicCommentUrl":   "https://www.wmata.com/about/leadership/board-of-directors/public-comment.html"
	"publicCommentLabel": "WMATA Board Public Comment"
	"riderAdvocacyUrl":   "https://www.smartergrowth.net/about/"
	"riderAdvocacyLabel": "Coalition for Smarter Growth"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All six Washington Metrorail lines (Red, Blue, Orange, Silver, Yellow, Green) across DC, MD, and VA."
		"excludedSummary":  "Metrobus local/express routes and suburban county bus systems."
		"excludesLocalBus": true
	}
	"stopCities": {
		"STN_A09": "Bethesda, MD"
		"STN_A14": "Rockville, MD"
		"STN_A15": "Rockville, MD"
		"STN_B08": "Silver Spring, MD"
		"STN_C07": "Arlington, VA"
		"STN_C09": "Arlington, VA"
		"STN_C10": "Arlington, VA"
		"STN_C13": "Alexandria, VA"
		"STN_D13": "New Carrollton, MD"
		"STN_E09": "College Park, MD"
		"STN_E10": "Greenbelt, MD"
		"STN_J03": "Alexandria, VA"
		"STN_N06": "Reston, VA"
		"STN_N10": "Ashburn, VA"
		"STN_N12": "Ashburn, VA"
	}
}
