package feeds

feeds: "de-vbb": {
	id:                    "de-vbb"
	file:                  "de-vbb.zip"
	url:                   "https://www.vbb.de/gtfs"
	name:                  "VBB Berlin-Brandenburg (S-Bahn / U-Bahn / Tram / RE)"
	mode:                  "METRO"
	region:                "germany"
	defaultCity:           "Berlin, Germany"
	defaultLocode:         "DEBER"
	tzOffsetMin:           60
	codePrefix:            "VB"
	railOnly:              true
	autoIndexRail:         true
	defaultAllowTransfers: true
	transferClass:         "open-turn-up-and-go"
	agencyName:            "Verkehrsverbund Berlin-Brandenburg (VBB)"
	websiteUrl:            "https://www.vbb.de/en/"
	agencyUrl:             "https://www.vbb.de/"
	termsUrl:              "https://creativecommons.org/licenses/by/4.0/"
	licenseName:           "Creative Commons Attribution 4.0 (CC BY 4.0)"
	license: {
		name: "Creative Commons Attribution 4.0 International (CC BY 4.0)"
		url:  "https://creativecommons.org/licenses/by/4.0/"
		spdx: "CC-BY-4.0"
	}
	attribution:        "Data provided by Verkehrsverbund Berlin-Brandenburg (VBB) (CC BY 4.0)."
	attributionText:    "Schedule data provided by Verkehrsverbund Berlin-Brandenburg (VBB) under CC BY 4.0."
	requiredDisclaimer: "WaitGrade is an independent project and is not affiliated with or endorsed by VBB, BVG, or S-Bahn Berlin. Schedule data is provided 'as is' without warranty."
	hostProvider:       "VBB Open Data"
	feedKind:           "gtfs-static-regular"
	coverage: {
		includedSummary:  "Berlin S-Bahn, U-Bahn, trams, and Berlin-Brandenburg regional rail (RE/RB)."
		excludedSummary:  "Local urban and regional bus routes and ferries."
		excludesLocalBus: true
	}
	stopCities: {
		"de:12054:900230999": "Potsdam, Germany"
		"de:12061:900260009": "Schönefeld, Germany"
	}
}
