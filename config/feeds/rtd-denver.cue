package feeds

feeds: "rtd-denver": {
	agency:               "rtd-denver"
	url:                  "https://www.rtd-denver.com/files/gtfs/google_transit.zip"
	redistributionPolicy: "derived_only"
	name:                 "RTD Rail, Flatiron Flyer & Frequent Bus"
	mode:                 "LRT"
	region:               "denver"
	defaultCity:          "Denver, CO"
	tzOffsetMin:          -420
	codePrefix:           "RTD"
	railOnly:             true
	frequentBuses: {
		enabled:                   true
		minWeekdayTripsPerDir:     24
		maxDaytimeHeadwayMin:      30
		daytimeStartMin:           420
		daytimeEndMin:             1140
		oppositeSidePairMaxMeters: 75
	}
	brtRouteIds:           ["FF1", "FF2", "FF3", "FF4", "FF5"]
	brtRouteShortNames:    ["FF1", "FF2", "FF3", "FF4", "FF5"]
	autoIndexRail:         true
	defaultAllowTransfers: true
	mergeDirectionalStops: true
	websiteUrl:            "https://www.rtd-denver.com/"
	license: {
		name: "RTD Open Spatial Data Terms"
		url:  "https://www.rtd-denver.com/open-records/open-spatial-information/gtfs"
	}
	attributionText:    "Schedule data provided by the Regional Transportation District (RTD)."
	requiredDisclaimer: "WaitGrade is an independent site and is not affiliated with or endorsed by RTD. Schedule data is provided 'as is' without warranty."
	feedKind:           "gtfs-static-regular"
	coverage: {
		includedSummary:  "RTD commuter rail (A, B, G, N Lines), light rail (C, D, E, R, T, W Lines), Flatiron Flyer BRT (FF1–FF5), and frequent bus routes (24+ weekday trips/direction or ≤ 30 min daytime headways)."
		excludedSummary:  "Lower-frequency local and peak-only regional bus routes."
		excludesLocalBus: false
	}
}
