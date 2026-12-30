package feeds

feeds: trimet: {
	agency:               "trimet"
	url:                  "https://developer.trimet.org/schedule/gtfs.zip"
	redistributionPolicy: "derived_only"
	name:                 "TriMet MAX, WES, Portland Streetcar & Frequent Bus"
	mode:                 "LRT"
	region:               "portland"
	defaultCity:          "Portland, OR"
	tzOffsetMin:          -480
	codePrefix:           "TM"
	railOnly:             true
	frequentBuses: {
		enabled:                   true
		minWeekdayTripsPerDir:     24
		maxDaytimeHeadwayMin:      30
		daytimeStartMin:           420
		daytimeEndMin:             1140
		oppositeSidePairMaxMeters: 75
	}
	brtRouteIds:           ["2"]
	brtRouteShortNames:    ["FX2"]
	autoIndexRail:         true
	defaultAllowTransfers: true
	mergeDirectionalStops: true
	websiteUrl:            "https://trimet.org/"
	license: {
		name: "TriMet Developer Terms of Use"
		url:  "https://developer.trimet.org/terms_of_use.shtml"
	}
	attributionText:    "Schedule data provided by TriMet (including MAX Light Rail, WES Commuter Rail, Portland Streetcar, Portland Aerial Tram, and FX2-Division)."
	requiredDisclaimer: "WaitGrade is an independent site and is not affiliated with or endorsed by TriMet or Portland Streetcar. Schedule data is provided 'as is' without warranty."
	feedKind:           "gtfs-static-regular"
	coverage: {
		includedSummary:  "TriMet MAX Light Rail (Blue, Green, Orange, Red, Yellow), WES Commuter Rail, Portland Streetcar (A, B, NS), Portland Aerial Tram, FX2-Division BRT, and frequent bus routes (24+ weekday trips/direction or ≤ 30 min daytime headways)."
		excludedSummary:  "Lower-frequency local bus routes."
		excludesLocalBus: false
	}
}
