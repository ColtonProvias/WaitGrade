package feeds

feeds: "sd-mts": {
	agency:               "sd-mts"
	url:                  "https://www.sdmts.com/google_transit_files/google_transit.zip"
	redistributionPolicy: "derived_only"
	name:                 "MTS Trolley, Rapid & Frequent Bus"
	mode:                 "LRT"
	region:               "san-diego"
	defaultCity:          "San Diego, CA"
	tzOffsetMin:          -480
	codePrefix:           "MTS"
	railOnly:             true
	frequentBuses: {
		enabled:                   true
		minWeekdayTripsPerDir:     24
		maxDaytimeHeadwayMin:      30
		daytimeStartMin:           420
		daytimeEndMin:             1140
		oppositeSidePairMaxMeters: 75
	}
	brtRouteIds:           ["215", "225", "235", "280", "290"]
	brtRouteShortNames:    ["215", "225", "235", "280", "290"]
	autoIndexRail:         true
	defaultAllowTransfers: true
	mergeDirectionalStops: true
	websiteUrl:            "https://www.sdmts.com/"
	license: {
		name: "MTS Developer License Agreement"
		url:  "https://www.sdmts.com/business-center/app-developers/terms-and-conditions"
	}
	attributionText:    "Schedule data provided by the San Diego Metropolitan Transit System (MTS)."
	requiredDisclaimer: "WaitGrade is an independent site and is not affiliated with or endorsed by MTS. Schedule data is provided 'as is' without warranty."
	feedKind:           "gtfs-static-regular"
	coverage: {
		includedSummary:  "MTS Trolley (Blue, Copper, Green, Orange, Silver), Coronado Ferry, Rapid BRT routes (215, 225, 235, 280, 290), and frequent bus routes (24+ weekday trips/direction or ≤ 30 min daytime headways)."
		excludedSummary:  "Lower-frequency local bus routes."
		excludesLocalBus: false
	}
}
