package feeds

feeds: "patco": {
	"id":                    "patco"
	"file":                  "patco.zip"
	"url":                   "https://rapid.nationalrtap.org/GTFSFileManagement/UserUploadFiles/13562/PATCO_GTFS.zip"
	"name":                  "PATCO Speedline"
	"mode":                  "METRO"
	"region":                "philadelphia"
	"defaultCity":           "Camden, NJ"
	"defaultLocode":         "USCDE"
	"tzOffsetMin":           -300
	"codePrefix":            "PC"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "Port Authority Transit Corporation (PATCO)"
	"websiteUrl":            "https://www.ridepatco.org/"
	"agencyUrl":             "https://www.ridepatco.org/"
	"termsUrl":              "https://www.ridepatco.org/schedules/"
	"licenseName":           "PATCO Public GTFS Schedule Data"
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
	"stopCities": {
		"1":  "Lindenwold, NJ"
		"8":  "Camden, NJ"
		"9":  "Camden, NJ"
		"10": "Philadelphia, PA"
		"11": "Philadelphia, PA"
		"12": "Philadelphia, PA"
		"13": "Philadelphia, PA"
		"14": "Philadelphia, PA"
	}
}
