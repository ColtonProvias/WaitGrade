package feeds

feeds: nctd: {
	agency:               "nctd"
	url:                  "https://gonctd.com/google_transit.zip"
	redistributionPolicy: "derived_only"
	name:                 "NCTD COASTER, SPRINTER & BREEZE"
	mode:                 "RAIL"
	region:               "san-diego"
	defaultCity:          "Oceanside, CA"
	tzOffsetMin:          -480
	codePrefix:           "NCTD"
	railOnly:             true
	frequentBuses: {
		enabled:                   true
		minWeekdayTripsPerDir:     24
		maxDaytimeHeadwayMin:      30
		daytimeStartMin:           420
		daytimeEndMin:             1140
		oppositeSidePairMaxMeters: 75
	}
	brtRouteIds:           ["350"]
	brtRouteShortNames:    ["350"]
	autoIndexRail:         true
	defaultAllowTransfers: true
	mergeDirectionalStops: true
	websiteUrl:            "https://gonctd.com/"
	license: {
		name: "NCTD Open Transit Data"
		url:  "https://gonctd.com/"
	}
	attributionText:    "Schedule data provided by the North County Transit District (NCTD)."
	requiredDisclaimer: "WaitGrade is an independent site and is not affiliated with or endorsed by NCTD. Schedule data is provided 'as is' without warranty."
	feedKind:           "gtfs-static-regular"
	coverage: {
		includedSummary:  "NCTD COASTER commuter rail, SPRINTER hybrid rail, BREEZE Rapid 350, and frequent BREEZE bus routes (24+ weekday trips/direction or ≤ 30 min daytime headways)."
		excludedSummary:  "Lower-frequency BREEZE local bus routes."
		excludesLocalBus: false
	}
	stopMerges: [
		{
			target:  "28004"
			name:    "Solana Beach Station"
			aliases: ["28104"]
		},
	]
}
