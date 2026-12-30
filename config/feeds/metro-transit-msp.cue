package feeds

feeds: "metro-transit-msp": {
	agency:               "metro-transit-msp"
	url:                  "https://svc.metrotransit.org/mtgtfs/gtfs.zip"
	redistributionPolicy: "derived_only"
	name:                 "Metro Transit METRO Rail, BRT & Frequent Bus"
	mode:                 "LRT"
	region:               "minneapolis"
	defaultCity:          "Minneapolis, MN"
	tzOffsetMin:          -360
	codePrefix:           "MSP"
	railOnly:             true
	frequentBuses: {
		enabled:                   true
		minWeekdayTripsPerDir:     24
		maxDaytimeHeadwayMin:      30
		daytimeStartMin:           420
		daytimeEndMin:             1140
		oppositeSidePairMaxMeters: 75
	}
	brtRouteIds:           ["903", "904", "905", "921", "922", "923", "924", "925"]
	brtRouteShortNames:    ["Red", "Orange", "Gold", "A Line", "B Line", "C Line", "D Line", "E Line"]
	autoIndexRail:         true
	defaultAllowTransfers: true
	mergeDirectionalStops: true
	websiteUrl:            "https://www.metrotransit.org/"
	license: {
		name: "Metro Transit GTFS Open Data"
		url:  "https://svc.metrotransit.org/"
	}
	attributionText:    "Schedule data provided by Metro Transit (Metropolitan Council)."
	requiredDisclaimer: "WaitGrade is an independent site and is not affiliated with or endorsed by Metro Transit or the Metropolitan Council. Schedule data is provided 'as is' without warranty."
	feedKind:           "gtfs-static-regular"
	coverage: {
		includedSummary:  "METRO Blue and Green light rail, Airport Shuttle, METRO A, B, C, D, E, Gold, Orange, and Red BRT lines, and frequent bus routes (24+ weekday trips/direction or ≤ 30 min daytime headways)."
		excludedSummary:  "Lower-frequency local and peak-only express bus routes."
		excludesLocalBus: false
	}
}
