package feeds

feeds: "de-fernverkehr": {
	id:                    "de-fernverkehr"
	file:                  "de-fernverkehr.zip"
	url:                   "https://download.gtfs.de/germany/fv_free/latest.zip"
	name:                  "DB Fernverkehr (ICE / IC / EC)"
	mode:                  "HSR"
	region:                "germany"
	defaultCity:           "Berlin, Germany"
	defaultLocode:         "DEBER"
	tzOffsetMin:           60
	codePrefix:            "FV"
	railOnly:              true
	autoIndexRail:         true
	defaultAllowTransfers: true
	defaultServiceClass:   "intercity"
	transferClass:         "reserved-intercity"
	minGuaranteedConnMin:  30
	agencyName:            "DB Fernverkehr AG (via DELFI e.V. / gtfs.de)"
	websiteUrl:            "https://www.bahn.com/en"
	agencyUrl:             "https://gtfs.de/"
	termsUrl:              "https://creativecommons.org/licenses/by/4.0/"
	licenseName:           "Creative Commons Attribution 4.0 (CC BY 4.0)"
	license: {
		name: "Creative Commons Attribution 4.0 International (CC BY 4.0)"
		url:  "https://creativecommons.org/licenses/by/4.0/"
		spdx: "CC-BY-4.0"
	}
	attribution:        "Data provided by DELFI e.V. via gtfs.de (CC BY 4.0)."
	attributionText:    "German long-distance rail timetable data provided by DELFI e.V. via gtfs.de under CC BY 4.0."
	requiredDisclaimer: "WaitGrade is an independent project and is not affiliated with or endorsed by Deutsche Bahn AG, DB Fernverkehr AG, DELFI e.V., or gtfs.de. Schedule data is provided 'as is' without warranty."
	hostProvider:       "gtfs.de / DELFI e.V."
	feedKind:           "gtfs-static-regular"
	coverage: {
		includedSummary:  "German long-distance rail services (ICE, IC, EC, and cross-border long-distance operators)."
		excludedSummary:  "Regional rail (RE/RB), S-Bahn, U-Bahn, trams, and local buses."
		excludesLocalBus: true
	}
	stopCities: {
		"name:S+U Berlin Hauptbahnhof":             "Berlin, Germany"
		"name:S Südkreuz Bhf (Berlin)":             "Berlin, Germany"
		"name:S Ostbahnhof (Berlin)":               "Berlin, Germany"
		"name:S Ostkreuz Bhf (Berlin)":             "Berlin, Germany"
		"name:S+U Gesundbrunnen Bhf (Berlin)":      "Berlin, Germany"
		"name:S Spandau Bhf (Berlin)":              "Berlin, Germany"
		"name:S+U Zoologischer Garten Bhf (Berlin)": "Berlin, Germany"
		"name:S Potsdam Hauptbahnhof":              "Potsdam, Germany"
		"name:Flughafen BER":                       "Schönefeld, Germany"
		"name:München Hbf":                         "Munich, Germany"
		"name:Frankfurt (Main) Hauptbahnhof":       "Frankfurt, Germany"
		"name:Hamburg Hbf Fernbahn":                "Hamburg, Germany"
		"name:Köln Hbf":                            "Cologne, Germany"
		"name:Hannover Hauptbahnhof":               "Hanover, Germany"
		"name:Leipzig Hbf":                         "Leipzig, Germany"
		"name:Düsseldorf Hbf":                      "Düsseldorf, Germany"
	}
}
