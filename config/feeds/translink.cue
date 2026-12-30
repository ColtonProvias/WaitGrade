package feeds

feeds: "translink": {
	agency:               "translink"
	url:                  "https://gtfs-static.translink.ca/gtfs/google_transit.zip"
	redistributionPolicy: "derived_only"
	name:                 "TransLink"
	mode:                 "METRO"
	region:               "vancouver"
	defaultCity:          "Vancouver, BC"
	tzOffsetMin:          -480
	codePrefix:           "TL"
	railOnly:             true
	excludeRouteTypes:    ["715"]
	brtRouteShortNames:   ["R1", "R2", "R3", "R4", "R5", "R6"]
	frequentBuses: {
		enabled:                   true
		maxDaytimeHeadwayMin:      30
		minWeekdayTripsPerDir:     24
		daytimeStartMin:           420
		daytimeEndMin:             1140
		oppositeSidePairMaxMeters: 75
	}
	autoIndexRail:         true
	defaultAllowTransfers: true
	mergeDirectionalStops: true
	websiteUrl:            "https://www.translink.ca/"
	license: {
		name: "TransLink GTFS Static Data Terms and Conditions"
		url:  "https://www.translink.ca/about-us/doing-business-with-translink/app-developer-resources/gtfs/gtfs-data"
	}
	attributionText:    "Route and arrival data used in this product or service is provided by permission of TransLink."
	requiredDisclaimer: "Route and arrival data used in this product or service is provided by permission of TransLink. TransLink assumes no responsibility for the accuracy or currency of the Data used in this product or service."
	feedKind:           "gtfs-static-regular"
	coverage: {
		includedSummary:  "SkyTrain (Expo, Millennium, and Canada Lines), SeaBus, West Coast Express, RapidBus R1–R6, and frequent TransLink bus routes (24+ weekday trips/direction or ≤ 30 min daytime headways)."
		excludedSummary:  "HandyDART demand-responsive service, infrequent local buses, peak-only routes, and night-only buses."
		excludesLocalBus: false
	}
}
