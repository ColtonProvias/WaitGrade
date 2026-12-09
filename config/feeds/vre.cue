package feeds

feeds: "vre": {
	"id":                    "vre"
	"file":                  "vre.zip"
	"url":                   "https://gtfs.vre.org/containercdngtfsupload/google_transit.zip"
	"name":                  "VRE"
	"mode":                  "RAIL"
	"region":                "dc-baltimore"
	"defaultCity":           "Washington, DC"
	"defaultLocode":         "USWAS"
	"tzOffsetMin":           -300
	"codePrefix":            "VR"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"locationHint":          "Northern Virginia & Washington, DC · Virginia Railway Express"
	"agencyName":            "Virginia Railway Express (VRE)"
	"agencyUrl":             "https://www.vre.org/"
	"termsUrl":              "https://www.vre.org/about/gtfs/"
	"licenseName":           "VRE Public GTFS Schedule Data"
	"attributionText":       "Commuter rail schedules provided by Virginia Railway Express (VRE)."
	"requiredDisclaimer":    "WaitGrade is not affiliated with or endorsed by VRE. Schedule data is provided 'as is' without warranty."
	"hostProvider":          "VRE CDN (gtfs.vre.org)"
	"feedKind":              "gtfs-static-regular"
	"stopCities": {
		"00000000000000000000000000000003": "Arlington, VA"
		"00000000000000000000000000000004": "Alexandria, VA"
		"00000000000000000000000000000005": "Alexandria, VA"
		"00000000000000000000000000000007": "Woodbridge, VA"
		"00000000000000000000000000000009": "Quantico, VA"
		"0000000000000000000000000000000C": "Fredericksburg, VA"
		"00000000000000000000000000000011": "Manassas, VA"
		"00000000000000000000000000000012": "Manassas, VA"
	}
}
