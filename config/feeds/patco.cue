package feeds

feeds: "patco": {
	"agency":                "patco"
	"url":                   "https://rapid.nationalrtap.org/GTFSFileManagement/UserUploadFiles/13562/PATCO_GTFS.zip"
	"name":                  "PATCO Speedline"
	"mode":                  "METRO"
	"region":                "philadelphia"
	"defaultCity":           "Camden, NJ"
	"tzOffsetMin":           -300
	"codePrefix":            "PC"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://www.ridepatco.org/"
	"license": {
		"name": "PATCO Public GTFS Schedule Data"
		"url":  "https://www.ridepatco.org/schedules/"
	}
	"attributionText":    "PATCO Speedline schedule data provided by the Delaware River Port Authority / PATCO."
	"requiredDisclaimer": "WaitGrade is not affiliated with or endorsed by DRPA or PATCO. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "National RTAP GTFS Mirror (PATCO)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "PATCO Speedline rapid transit (Center City Philadelphia–Camden–Lindenwold, NJ)."
		"excludedSummary":  "Rail-only agency feed; connecting NJ Transit and SEPTA local buses are excluded."
		"excludesLocalBus": true
	}
}
