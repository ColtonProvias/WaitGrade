package feeds

feeds: "go-transit": {
	"id":            "go-transit"
	"file":          "go-transit.zip"
	"url":           "https://assets.metrolinx.com/raw/upload/Documents/Metrolinx/Open%20Data/GO-GTFS.zip"
	"name":          "GO Transit"
	"mode":          "RAIL"
	"region":        "toronto"
	"defaultCity":   "Toronto, ON"
	"defaultLocode": "CATOR"
	"tzOffsetMin":   -300
	"codePrefix":    "GO"
	"railOnly":      true
	"frequentBuses": {
		"enabled": true
	}
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"agencyName":            "Metrolinx / GO Transit"
	"operatorGroup":         "Metrolinx"
	"websiteUrl":            "https://www.gotransit.com/"
	"agencyUrl":             "https://www.gotransit.com/"
	"termsUrl":              "https://www.metrolinx.com/en/about-us/open-data"
	"licenseName":           "Metrolinx Open Data"
	"license": {
		"name": "Metrolinx Open Data"
		"url":  "https://www.metrolinx.com/en/about-us/open-data"
	}
	"attributionText":    "Schedule data provided by Metrolinx Open Data for GO Transit."
	"requiredDisclaimer": "WaitGrade is an independent site and is not affiliated with, sponsored by, or endorsed by Metrolinx or GO Transit. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "Metrolinx Open Data"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All seven GO Transit commuter rail corridors (Lakeshore West/East, Kitchener, Barrie, Stouffville, Richmond Hill, Milton) and frequent GO bus routes (45+ weekday trips/direction or ≤15 min daytime headways)."
		"excludedSummary":  "Infrequent or peak-only GO regional bus routes and local municipal bus agencies."
		"excludesLocalBus": false
	}
	"stopCities": {
		"PO":   "Mississauga, ON"
		"CL":   "Mississauga, ON"
		"CO":   "Mississauga, ON"
		"DI":   "Mississauga, ON"
		"ER":   "Mississauga, ON"
		"ME":   "Mississauga, ON"
		"SR":   "Mississauga, ON"
		"LS":   "Mississauga, ON"
		"MA":   "Mississauga, ON"
		"OA":   "Oakville, ON"
		"BO":   "Oakville, ON"
		"AP":   "Burlington, ON"
		"BU":   "Burlington, ON"
		"AL":   "Burlington, ON"
		"HA":   "Hamilton, ON"
		"WR":   "Hamilton, ON"
		"CF":   "Hamilton, ON"
		"SCTH": "St. Catharines, ON"
		"NI":   "Niagara Falls, ON"
		"BE":   "Brampton, ON"
		"BR":   "Brampton, ON"
		"MO":   "Brampton, ON"
		"GE":   "Georgetown, ON"
		"AC":   "Acton, ON"
		"GL":   "Guelph, ON"
		"KI":   "Kitchener, ON"
		"SF":   "Stratford, ON"
		"ML":   "Milton, ON"
		"PIN":  "Pickering, ON"
		"AJ":   "Ajax, ON"
		"WH":   "Whitby, ON"
		"OS":   "Oshawa, ON"
		"UI":   "Markham, ON"
		"MK":   "Markham, ON"
		"CE":   "Markham, ON"
		"MR":   "Markham, ON"
		"MJ":   "Markham, ON"
		"ST":   "Stouffville, ON"
		"LI":   "Stouffville, ON"
		"LA":   "Richmond Hill, ON"
		"RI":   "Richmond Hill, ON"
		"GO":   "Richmond Hill, ON"
		"BM":   "Richmond Hill, ON"
		"RU":   "Vaughan, ON"
		"MP":   "Vaughan, ON"
		"KC":   "King City, ON"
		"AU":   "Aurora, ON"
		"NE":   "Newmarket, ON"
		"EA":   "East Gwillimbury, ON"
		"BD":   "Bradford, ON"
		"BA":   "Barrie, ON"
		"AD":   "Barrie, ON"
	}
}
