package feeds

feeds: "smart": {
	"id":                    "smart"
	"file":                  "smart.zip"
	"url":                   "https://data.trilliumtransit.com/gtfs/smart-ca-us/smart-ca-us.zip"
	"name":                  "SMART"
	"mode":                  "RAIL"
	"region":                "bay-area"
	"defaultCity":           "Larkspur, CA"
	"defaultLocode":         "USLRK"
	"tzOffsetMin":           -480
	"codePrefix":            "SM"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": false
	"branding": {
		"collapseKey":      "smart"
		"defaultShortName": "SMART"
		"defaultLongName":  "Main Line"
		"defaultColor":     "#007A3D"
	}
	"agencyName":  "Sonoma-Marin Area Rail Transit District (SMART)"
	"websiteUrl":  "https://www.sonomamarintrain.org/"
	"agencyUrl":   "https://www.sonomamarintrain.org/"
	"termsUrl":    "https://www.sonomamarintrain.org/"
	"licenseName": "SMART GTFS Schedule Feed"
	"license": {
		"name": "SMART GTFS Schedule Feed"
		"url":  "https://www.sonomamarintrain.org/"
	}
	"attributionText":    "Schedule data published for Sonoma-Marin Area Rail Transit (SMART), hosted via Trillium / Optibus."
	"requiredDisclaimer": "WaitGrade is an independent site and is not affiliated with or endorsed by SMART. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "Trillium / Optibus"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "SMART passenger rail corridor across Sonoma and Marin counties (Larkspur–Santa Rosa Airport–Windsor)."
		"excludedSummary":  "SMART Connect shuttles and Sonoma/Marin local transit buses."
		"excludesLocalBus": true
	}
	"stopCities": {
		"3478094": "Santa Rosa, CA"
		"3478098": "Santa Rosa, CA"
		"3478099": "Santa Rosa, CA"
		"3478100": "Rohnert Park, CA"
		"3478101": "Cotati, CA"
		"3478102": "Petaluma, CA"
		"3478103": "Novato, CA"
		"3478104": "Novato, CA"
		"3478105": "Novato, CA"
		"3478106": "San Rafael, CA"
		"3478107": "San Rafael, CA"
		"3478108": "Larkspur, CA"
		"4250794": "Petaluma, CA"
		"4251896": "Windsor, CA"
	}
}
