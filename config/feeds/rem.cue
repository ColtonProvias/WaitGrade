package feeds

feeds: "rem": {
	"agency":                "rem"
	"url":                   "https://gtfs.gpmmom.ca/gtfs/gtfs.zip"
	"name":                  "REM"
	"mode":                  "METRO"
	"region":                "montreal"
	"defaultCity":           "Montreal, QC"
	"tzOffsetMin":           -300
	"codePrefix":            "RM"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://rem.info/en"
	"license": {
		"name": "REM / GPMM Open Data Licence"
		"url":  "https://rem.info/en/open-data"
	}
	"attributionText":    "Schedule data published by Réseau express métropolitain (GPMM)."
	"requiredDisclaimer": "WaitGrade is an independent project and is not affiliated with, sponsored by, or endorsed by REM or CDPQ Infra. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "GPMM Open Data"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Réseau express métropolitain (REM) automated light metro line and active branches published in the live feed."
		"excludedSummary":  "RTL, STM, and exo feeder shuttle buses."
		"excludesLocalBus": true
	}
}
