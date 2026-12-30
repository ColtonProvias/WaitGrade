package feeds

feeds: "kc-metro-rapid": {
	"agency":      "kc-metro-rapid"
	"url":         "https://gtfs.sound.obaweb.org/prod/1_gtfs.zip"
	"name":        "King County Metro RapidRide, Streetcar & Water Taxi"
	"mode":        "BRT"
	"region":      "seattle"
	"defaultCity": "Seattle, WA"
	"tzOffsetMin": -480
	"codePrefix":  "KC"
	"railOnly":    true
	"frequentBuses": {
		"enabled":                   true
		"minWeekdayTripsPerDir":     24
		"maxDaytimeHeadwayMin":      30
		"daytimeStartMin":           420
		"daytimeEndMin":             1140
		"oppositeSidePairMaxMeters": 75
	}
	"brtRouteIds":           ["100512", "102548", "102576", "102581", "102615", "102619", "102736", "102745"]
	"brtRouteShortNames":    ["A Line", "B Line", "C Line", "D Line", "E Line", "F Line", "G Line", "H Line"]
	"autoIndexRail":         true
	"defaultAllowTransfers": true
	"mergeDirectionalStops": true
	"websiteUrl":            "https://kingcounty.gov/en/dept/metro"
	"license": {
		"name": "King County Metro Open Data"
		"url":  "https://kingcounty.gov/en/dept/metro/rider-tools/mobile-and-web-apps"
	}
	"attributionText":    "Schedule data provided by King County Metro Transit (RapidRide, Seattle Streetcar, and King County Water Taxi)."
	"requiredDisclaimer": "WaitGrade is an independent site and is not affiliated with or endorsed by King County Metro or the City of Seattle. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "OneBusAway / Sound Transit"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "King County Metro RapidRide A–H BRT lines, Seattle Streetcar (First Hill & South Lake Union), King County Water Taxi (West Seattle & Vashon), and frequent bus routes (24+ weekday trips per direction or ≤ 30 min daytime headways)."
		"excludedSummary":  "Infrequent local, peak-only express, and low-frequency trolleybus routes."
		"excludesLocalBus": false
	}
	"stopMerges": [
		{
			"target":  "1907"
			"name":    "Pier 50 Water Taxi Terminal"
			"aliases": ["1889"]
		},
		{
			"target":  "60921"
			"name":    "Tukwila International Blvd Station"
			"aliases": ["60922", "60923"]
		},
		{
			"target":  "59881"
			"name":    "Tukwila Sounder Station"
			"aliases": ["59882"]
		},
		{
			"target":  "52304"
			"name":    "Burien Transit Center"
			"aliases": ["52303", "52306"]
		},
		{
			"target":  "1651"
			"name":    "5th & Jackson"
			"aliases": ["1652"]
		},
		{
			"target":  "431"
			"name":    "3rd Ave & Pike St"
			"aliases": ["575", "433"]
		},
		{
			"target":  "481"
			"name":    "3rd Ave & Columbia St"
			"aliases": ["538"]
		},
		{
			"target":  "13721"
			"name":    "15th Ave NW & NW Market St"
			"aliases": ["14230"]
		},
	]
	"stopCities": {
		"60670": "Federal Way, WA"
		"60680": "Federal Way, WA"
		"60710": "Federal Way, WA"
		"60720": "Federal Way, WA"
		"60748": "Federal Way, WA"
		"60750": "Federal Way, WA"
		"61230": "Federal Way, WA"
		"60752": "Federal Way, WA"
		"61220": "Federal Way, WA"
		"60760": "Federal Way, WA"
		"60780": "Kent, WA"
		"60790": "Kent, WA"
		"48949": "Kent, WA"
		"61180": "Kent, WA"
		"50479": "Kent, WA"
		"50480": "Des Moines, WA"
		"60810": "Des Moines, WA"
		"60830": "Des Moines, WA"
		"60840": "SeaTac, WA"
		"60850": "SeaTac, WA"
		"60860": "SeaTac, WA"
		"61100": "SeaTac, WA"
		"60910": "SeaTac, WA"
		"52800": "SeaTac, WA"
		"80151": "SeaTac, WA"
		"79972": "SeaTac, WA"
		"58111": "Tukwila, WA"
		"59876": "Tukwila, WA"
		"59877": "Tukwila, WA"
		"59873": "Tukwila, WA"
		"59872": "Tukwila, WA"
		"58104": "Tukwila, WA"
		"58102": "Tukwila, WA"
		"59879": "Tukwila, WA"
		"59878": "Tukwila, WA"
		"54201": "Tukwila, WA"
		"59868": "Tukwila, WA"
		"54204": "Tukwila, WA"
		"50145": "Tukwila, WA"
		"49290": "Tukwila, WA"
		"53975": "Burien, WA"
		"52300": "Burien, WA"
		"47660": "Burien, WA"
		"52281": "Burien, WA"
		"52240": "Burien, WA"
		"52200": "Burien, WA"
		"51551": "Burien, WA"
		"80761": "Renton, WA"
		"55927": "Renton, WA"
		"46579": "Renton, WA"
		"46585": "Renton, WA"
		"46595": "Renton, WA"
		"75810": "Shoreline, WA"
		"75800": "Shoreline, WA"
		"75790": "Shoreline, WA"
		"75780": "Shoreline, WA"
		"75770": "Shoreline, WA"
		"75760": "Shoreline, WA"
		"75750": "Shoreline, WA"
		"75740": "Shoreline, WA"
		"75730": "Shoreline, WA"
		"75700": "Shoreline, WA"
		"68160": "Bellevue, WA"
		"68150": "Bellevue, WA"
		"67500": "Bellevue, WA"
		"68094": "Bellevue, WA"
		"68100": "Bellevue, WA"
		"68750": "Bellevue, WA"
		"68780": "Bellevue, WA"
		"68788": "Bellevue, WA"
		"68784": "Redmond, WA"
		"68411": "Redmond, WA"
		"71329": "Redmond, WA"
		"73243": "Redmond, WA"
		"73366": "Redmond, WA"
		"73240": "Redmond, WA"
		"73391": "Redmond, WA"
		"73410": "Redmond, WA"
		"73412": "Redmond, WA"
		"73872": "Redmond, WA"
	}
}
