package feeds

feeds: "fr-idfm": {
	id:                    "fr-idfm"
	file:                  "fr-idfm.zip"
	url:                   "https://eu.ftp.opendatasoft.com/stif/GTFS/IDFM-gtfs.zip"
	name:                  "Île-de-France Mobilités (Paris Métro / RER / Tram)"
	mode:                  "METRO"
	region:                "france"
	defaultCity:           "Paris, France"
	defaultLocode:         "FRPAR"
	tzOffsetMin:           60
	codePrefix:            "ID"
	railOnly:              true
	autoIndexRail:         true
	defaultAllowTransfers: true
	transferClass:         "open-turn-up-and-go"
	agencyName:            "Île-de-France Mobilités (IDFM)"
	websiteUrl:            "https://www.iledefrance-mobilites.fr/en"
	agencyUrl:             "https://www.iledefrance-mobilites.fr/"
	termsUrl:              "https://www.etalab.gouv.fr/wp-content/uploads/2018/11/open-licence.pdf"
	licenseName:           "Licence Ouverte 2.0 (etalab-2.0)"
	license: {
		name: "Licence Ouverte / Open Licence 2.0 (Etalab)"
		url:  "https://www.etalab.gouv.fr/wp-content/uploads/2018/11/open-licence.pdf"
		spdx: "etalab-2.0"
	}
	attribution:        "Data provided by Île-de-France Mobilités (Licence Ouverte 2.0 / etalab-2.0)."
	attributionText:    "Schedule data provided by Île-de-France Mobilités (IDFM) under Licence Ouverte 2.0 (etalab-2.0)."
	requiredDisclaimer: "WaitGrade is an independent project and is not affiliated with or endorsed by Île-de-France Mobilités, RATP, or SNCF Transilien. Schedule data is provided 'as is' without warranty."
	hostProvider:       "Île-de-France Mobilités Open Data"
	feedKind:           "gtfs-static-regular"
	coverage: {
		includedSummary:  "Paris Métro (Lines 1–14), RER (A–E), Transilien commuter rail, and Île-de-France tramways."
		excludedSummary:  "RATP and Optile local bus routes, Montmartre funicular, and cable cars."
		excludesLocalBus: true
	}
	stopCities: {
		"IDFM:73699": "Roissy-en-France, France"
		"IDFM:73596": "Roissy-en-France, France"
	}
}
