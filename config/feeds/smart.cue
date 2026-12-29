package feeds

feeds: "smart": {
	"agency":                "smart"
	"url":                   "https://data.trilliumtransit.com/gtfs/smart-ca-us/smart-ca-us.zip"
	"name":                  "SMART"
	"mode":                  "RAIL"
	"region":                "bay-area"
	"defaultCity":           "Larkspur, CA"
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
	"websiteUrl": "https://www.sonomamarintrain.org/"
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
	}
}
