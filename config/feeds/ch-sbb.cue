package feeds

feeds: "ch-sbb": {
	id:                    "ch-sbb"
	file:                  "ch-sbb.zip"
	url:                   "https://data.opentransportdata.swiss/en/dataset/timetable-2027-gtfs2020/permalink"
	name:                  "SBB / Swiss National Rail"
	mode:                  "RAIL"
	region:                "switzerland"
	defaultCity:           "Zurich, Switzerland"
	defaultLocode:         "CHZRH"
	tzOffsetMin:           60
	codePrefix:            "CH"
	railOnly:              true
	autoIndexRail:         true
	defaultAllowTransfers: true
	transferClass:         "open-turn-up-and-go"
	agencyName:            "Swiss Federal Railways / Schweizerische Bundesbahnen (SBB CFF FFS)"
	websiteUrl:            "https://www.sbb.ch/en"
	agencyUrl:             "https://www.sbb.ch/"
	termsUrl:              "https://opentransportdata.swiss/en/terms-of-use/"
	licenseName:           "Swiss Open Government Data (opentransportdata.swiss)"
	license: {
		name: "Swiss Open Government Data (opentransportdata.swiss Terms of Use)"
		url:  "https://opentransportdata.swiss/en/terms-of-use/"
	}
	attribution:        "Data provided by opentransportdata.swiss / SBB CFF FFS."
	attributionText:    "Schedule data provided by the Open Data Platform Mobility Switzerland (opentransportdata.swiss) and SBB CFF FFS."
	requiredDisclaimer: "WaitGrade is an independent project and is not affiliated with or endorsed by SBB CFF FFS or opentransportdata.swiss. Schedule data is provided 'as is' without warranty."
	hostProvider:       "opentransportdata.swiss"
	feedKind:           "gtfs-static-regular"
	coverage: {
		includedSummary:  "Swiss national railway network (IC, IR, RE, S-Bahn, and urban trams across SBB, BLS, RhB, and partner railways)."
		excludedSummary:  "Swiss PostBus and local municipal buses, lake ferries, aerial lifts, and funiculars."
		excludesLocalBus: true
	}
	stopCities: {
		"Parentch:1:sloid:3000": "Zurich, Switzerland"
		"Parentch:1:sloid:3016": "Zurich, Switzerland"
		"Parentch:1:sloid:7000": "Bern, Switzerland"
		"Parentch:1:sloid:10":   "Basel, Switzerland"
		"Parentch:1:sloid:1008": "Geneva, Switzerland"
		"Parentch:1:sloid:1026": "Geneva, Switzerland"
		"Parentch:1:sloid:1120": "Lausanne, Switzerland"
		"Parentch:1:sloid:5000": "Lucerne, Switzerland"
		"Parentch:1:sloid:6000": "Winterthur, Switzerland"
		"Parentch:1:sloid:6302": "St. Gallen, Switzerland"
		"Parentch:1:sloid:5300": "Lugano, Switzerland"
	}
}
