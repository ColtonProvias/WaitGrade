package feeds

feeds: "fr-sncf": {
	id:                    "fr-sncf"
	file:                  "fr-sncf.zip"
	url:                   "https://eu.ftp.opendatasoft.com/sncf/plandata/Export_OpenData_SNCF_GTFS_NewTripId.zip"
	name:                  "SNCF National Rail"
	mode:                  "HSR"
	region:                "france"
	defaultCity:           "Paris, France"
	defaultLocode:         "FRPAR"
	tzOffsetMin:           60
	codePrefix:            "SN"
	railOnly:              true
	autoIndexRail:         true
	defaultAllowTransfers: true
	defaultServiceClass:   "intercity"
	transferClass:         "reserved-intercity"
	minGuaranteedConnMin:  30
	agencyName:            "SNCF Voyageurs"
	websiteUrl:            "https://www.sncf-voyageurs.com/en/"
	agencyUrl:             "https://www.sncf.com/"
	termsUrl:              "https://opendatacommons.org/licenses/odbl/1-0/"
	licenseName:           "Open Database License 1.0 (ODbL-1.0)"
	license: {
		name: "Open Database License 1.0 (ODbL)"
		url:  "https://opendatacommons.org/licenses/odbl/1-0/"
		spdx: "ODbL-1.0"
	}
	attribution:        "Data provided by SNCF Open Data (ODbL 1.0)."
	attributionText:    "Schedule data provided by SNCF Voyageurs via SNCF Open Data under the Open Database License (ODbL 1.0)."
	requiredDisclaimer: "WaitGrade is an independent project and is not affiliated with or endorsed by SNCF Voyageurs. Schedule data is provided 'as is' without warranty."
	hostProvider:       "SNCF Open Data"
	feedKind:           "gtfs-static-regular"
	coverage: {
		includedSummary:  "SNCF national and regional rail lines (TGV INOUI, OUIGO, Intercités, TER, and tram-trains)."
		excludedSummary:  "SNCF replacement coaches and local urban buses."
		excludesLocalBus: true
	}
	stopCities: {
		"StopArea:OCE87686006": "Paris, France"
		"StopArea:OCE87271007": "Paris, France"
		"StopArea:OCE87391003": "Paris, France"
		"StopArea:OCE87113001": "Paris, France"
		"StopArea:OCE87384008": "Paris, France"
		"StopArea:OCE87723197": "Lyon, France"
		"StopArea:OCE87751008": "Marseille, France"
		"StopArea:OCE87581009": "Bordeaux, France"
		"StopArea:OCE87223263": "Lille, France"
		"StopArea:OCE87286005": "Lille, France"
		"StopArea:OCE87212027": "Strasbourg, France"
	}
}
