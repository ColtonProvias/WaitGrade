package feeds

feeds: "stl": {
	"agency":      "stl"
	"url":         "https://stlaval.ca/datas/opendata/GTF_STL.zip"
	"name":        "STL"
	"mode":        "BUS"
	"region":      "montreal"
	"defaultCity": "Laval, QC"
	"tzOffsetMin": -300
	"codePrefix":  "STL"
	"railOnly":    true
	"frequentBuses": {
		"enabled":                   true
		"maxDaytimeHeadwayMin":      30
		"minWeekdayTripsPerDir":     24
		"daytimeStartMin":           420
		"daytimeEndMin":             1140
		"oppositeSidePairMaxMeters": 75
	}
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"websiteUrl":            "https://stlaval.ca/"
	"license": {
		"name": "Creative Commons Attribution 4.0 (CC-BY 4.0)"
		"url":  "https://www.donneesquebec.ca/recherche/dataset/https-www-stlaval-ca-datas-opendata-gtf_stl-zip"
		"spdx": "CC-BY-4.0"
	}
	"attributionText":    "Schedule data provided by Société de transport de Laval (STL) under CC-BY 4.0."
	"requiredDisclaimer": "WaitGrade is an independent site and is not affiliated with, sponsored by, or endorsed by the STL. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "STL Open Data (stlaval.ca)"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "Frequent Société de transport de Laval (STL) bus routes serving Laval and connecting Metro/REM terminals (at least 24 weekday trips per direction or daytime headways of 30 min or better)."
		"excludedSummary":  "Infrequent local, peak-only express, and school routes."
		"excludesLocalBus": false
	}
}
