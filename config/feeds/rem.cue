package feeds

feeds: "rem": {
	"id":                    "rem"
	"file":                  "rem.zip"
	"url":                   "https://gtfs.gpmmom.ca/gtfs/gtfs.zip"
	"name":                  "REM"
	"mode":                  "METRO"
	"region":                "montreal"
	"defaultCity":           "Montreal, QC"
	"defaultLocode":         "CAMTR"
	"tzOffsetMin":           -300
	"codePrefix":            "RM"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "Réseau express métropolitain (REM / GPMM)"
	"websiteUrl":            "https://rem.info/en"
	"agencyUrl":             "https://rem.info/"
	"termsUrl":              "https://rem.info/en/open-data"
	"licenseName":           "REM / GPMM Open Data Licence"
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
	"stopCities": {
		"ST_RIV_1": "Brossard, QC"
		"ST_DUQ_1": "Brossard, QC"
		"ST_PAN_1": "Brossard, QC"
		"ST_DEM_1": "Deux-Montagnes, QC"
		"ST_GRM_1": "Deux-Montagnes, QC"
		"ST_ILB_1": "Laval, QC"
		"ST_SDR_1": "Laval, QC"
		"ST_PTC_1": "Pointe-Claire, QC"
		"ST_JYV_1": "Kirkland, QC"
		"ST_SAB_1": "Sainte-Anne-de-Bellevue, QC"
	}
}
