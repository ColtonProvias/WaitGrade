package feeds

feeds: "de-vbb": {
	agency:      "de-vbb"
	url:         "https://www.vbb.de/gtfs"
	name:        "VBB Berlin-Brandenburg (S-Bahn / U-Bahn / Tram / RE)"
	mode:        "METRO"
	region:      "germany"
	defaultCity: "Berlin, Germany"
	tzOffsetMin: 60
	codePrefix:  "VB"
	railOnly:    true
	frequentBuses: {
		enabled:                   true
		minWeekdayTripsPerDir:     24
		maxDaytimeHeadwayMin:      30
		daytimeStartMin:           420
		daytimeEndMin:             1140
		oppositeSidePairMaxMeters: 75
	}
	autoIndexRail:         true
	defaultAllowTransfers: true
	transferClass:         "open-turn-up-and-go"
	websiteUrl:            "https://www.vbb.de/en/"
	license: {
		name: "Creative Commons Attribution 4.0 International (CC BY 4.0)"
		url:  "https://creativecommons.org/licenses/by/4.0/"
		spdx: "CC-BY-4.0"
	}
	attributionText:    "Schedule data provided by Verkehrsverbund Berlin-Brandenburg (VBB) under CC BY 4.0."
	requiredDisclaimer: "WaitGrade is an independent project and is not affiliated with or endorsed by VBB, BVG, or S-Bahn Berlin. Schedule data is provided 'as is' without warranty."
	hostProvider:       "VBB Open Data"
	feedKind:           "gtfs-static-regular"
	coverage: {
		includedSummary:  "Berlin S-Bahn, U-Bahn, trams, Berlin-Brandenburg regional rail (RE/RB), and frequent bus routes (24+ weekday trips per direction or ≤ 30 min daytime headways)."
		excludedSummary:  "Infrequent urban and regional bus routes and ferries."
		excludesLocalBus: false
	}
}
