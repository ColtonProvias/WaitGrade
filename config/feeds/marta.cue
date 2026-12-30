package feeds

feeds: marta: {
	agency:               "marta"
	url:                  "https://itsmarta.com/google_transit_feed/google_transit.zip"
	redistributionPolicy: "derived_only"
	name:                 "MARTA Rail, Streetcar, Rapid & Frequent Bus"
	mode:                 "METRO"
	region:               "atlanta"
	defaultCity:          "Atlanta, GA"
	tzOffsetMin:          -300
	codePrefix:           "MARTA"
	railOnly:             true
	frequentBuses: {
		enabled:                   true
		minWeekdayTripsPerDir:     24
		maxDaytimeHeadwayMin:      30
		daytimeStartMin:           420
		daytimeEndMin:             1140
		oppositeSidePairMaxMeters: 75
	}
	brtRouteIds:           ["30145"]
	brtRouteShortNames:    ["A"]
	autoIndexRail:         true
	defaultAllowTransfers: true
	mergeDirectionalStops: true
	websiteUrl:            "https://itsmarta.com/"
	license: {
		name: "MARTA App Developer Resources Terms"
		url:  "https://itsmarta.com/app-developer-resources.aspx"
	}
	attributionText:    "Schedule data provided by the Metropolitan Atlanta Rapid Transit Authority (MARTA)."
	requiredDisclaimer: "WaitGrade is an independent site and is not affiliated with or endorsed by MARTA. Schedule data is provided 'as is' without warranty."
	feedKind:           "gtfs-static-regular"
	coverage: {
		includedSummary:  "MARTA heavy rail (Blue, Gold, Green, Red), Atlanta Streetcar, Rapid A Line BRT, and frequent bus routes (24+ weekday trips/direction or ≤ 30 min daytime headways)."
		excludedSummary:  "Lower-frequency local bus routes."
		excludesLocalBus: false
	}
}
