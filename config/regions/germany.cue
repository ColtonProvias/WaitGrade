package regions

regions: germany: {
	crosswalks: [
		{
			code:       "DEBER-HBF"
			name:       "Berlin Hauptbahnhof"
			shortName:  "Berlin Hbf"
			city:       "Berlin, Germany"
			aliases:    ["berlin hbf", "berlin hauptbahnhof"]
			isFeatured: true
			feedStops: {
				"de-fernverkehr": "name:S+U Berlin Hauptbahnhof"
				"de-vbb":         "de:11000:900003201"
				"fr-sncf":        "StopArea:OCE80659698"
			}
		},
		{
			code:       "DEBER-SDK"
			name:       "Berlin Südkreuz"
			shortName:  "Südkreuz"
			city:       "Berlin, Germany"
			aliases:    ["berlin sudkreuz", "berlin südkreuz", "suedkreuz"]
			isFeatured: true
			feedStops: {
				"de-fernverkehr": "name:S Südkreuz Bhf (Berlin)"
				"de-vbb":         "de:11000:900058101"
				"fr-sncf":        "StopArea:OCE80659714"
			}
		},
		{
			code:       "DEBER-OST"
			name:       "Berlin Ostbahnhof"
			shortName:  "Ostbahnhof"
			city:       "Berlin, Germany"
			aliases:    ["berlin ostbahnhof"]
			isFeatured: false
			feedStops: {
				"de-fernverkehr": "name:S Ostbahnhof (Berlin)"
				"de-vbb":         "de:11000:900120005"
			}
		},
		{
			code:       "DEBER-OKZ"
			name:       "Berlin Ostkreuz"
			shortName:  "Ostkreuz"
			city:       "Berlin, Germany"
			aliases:    ["berlin ostkreuz", "ostkreuz"]
			isFeatured: true
			feedStops: {
				"de-fernverkehr": "name:S Ostkreuz Bhf (Berlin)"
				"de-vbb":         "de:11000:900120003"
			}
		},
		{
			code:       "DEBER-GSB"
			name:       "Berlin Gesundbrunnen"
			shortName:  "Gesundbrunnen"
			city:       "Berlin, Germany"
			aliases:    ["berlin gesundbrunnen", "gesundbrunnen"]
			isFeatured: false
			feedStops: {
				"de-fernverkehr": "name:S+U Gesundbrunnen Bhf (Berlin)"
				"de-vbb":         "de:11000:900007102"
				"fr-sncf":        "StopArea:OCE80077990"
			}
		},
		{
			code:       "DEBER-SPD"
			name:       "Berlin-Spandau"
			shortName:  "Spandau"
			city:       "Berlin, Germany"
			aliases:    ["berlin spandau", "spandau bhf"]
			isFeatured: false
			feedStops: {
				"de-fernverkehr": "name:S Spandau Bhf (Berlin)"
				"de-vbb":         "de:11000:900029101"
			}
		},
		{
			code:       "DEBER-ZOO"
			name:       "Berlin Zoologischer Garten"
			shortName:  "Zoo"
			city:       "Berlin, Germany"
			aliases:    ["zoologischer garten", "bahnhof zoo"]
			isFeatured: false
			feedStops: {
				"de-fernverkehr": "name:S+U Zoologischer Garten Bhf (Berlin)"
				"de-vbb":         "de:11000:900023201"
			}
		},
		{
			code:       "DEPOT-HBF"
			name:       "Potsdam Hauptbahnhof"
			shortName:  "Potsdam Hbf"
			city:       "Potsdam, Germany"
			aliases:    ["potsdam hbf", "potsdam hauptbahnhof"]
			isFeatured: false
			feedStops: {
				"de-fernverkehr": "name:S Potsdam Hauptbahnhof"
				"de-vbb":         "de:12054:900230999"
			}
		},
		{
			code:       "DESXF-BER"
			name:       "Flughafen BER"
			shortName:  "BER Airport"
			city:       "Schönefeld, Germany"
			aliases:    ["flughafen ber", "berlin airport", "ber airport"]
			isFeatured: true
			feedStops: {
				"de-fernverkehr": "name:Flughafen BER"
				"de-vbb":         "de:12061:900260009"
			}
		},
		{
			code:       "DEMUC-HBF"
			name:       "München Hbf"
			shortName:  "München Hbf"
			city:       "Munich, Germany"
			aliases:    ["munich hbf", "münchen hbf", "muenchen hbf"]
			isFeatured: true
			feedStops: {
				"de-fernverkehr": "name:München Hbf"
				"fr-sncf":        "StopArea:OCE80203471"
			}
		},
		{
			code:       "DEFRA-HBF"
			name:       "Frankfurt (Main) Hbf"
			shortName:  "Frankfurt Hbf"
			city:       "Frankfurt, Germany"
			aliases:    ["frankfurt hbf", "frankfurt main hbf"]
			isFeatured: true
			feedStops: {
				"de-fernverkehr": "name:Frankfurt (Main) Hauptbahnhof"
				"fr-sncf":        "StopArea:OCE80110684"
			}
		},
		{
			code:       "DELEJ-HBF"
			name:       "Leipzig Hbf"
			shortName:  "Leipzig Hbf"
			city:       "Leipzig, Germany"
			aliases:    ["leipzig hbf", "leipzig hauptbahnhof"]
			isFeatured: false
			feedStops: {
				"de-fernverkehr": "name:Leipzig Hbf"
				"de-vbb":         ["de:14713:8010205", "de:14713:8098205"]
			}
		},
		{
			code:       "DESTR-HBF"
			name:       "Stuttgart Hbf"
			shortName:  "Stuttgart Hbf"
			city:       "Stuttgart, Germany"
			aliases:    ["stuttgart hbf", "stuttgart hauptbahnhof"]
			isFeatured: false
			feedStops: {
				"ch-sbb":  "Parent8029034"
				"fr-sncf": "StopArea:OCE80290346"
			}
		},
	]
	stationOverrides: {
		"de-fernverkehr": {
			"name:Düsseldorf Hbf": {
				name:       "Düsseldorf Hbf"
				shortName:  "Düsseldorf Hbf"
				isFeatured: false
			}
			"name:Hamburg Hbf Fernbahn": {
				name:       "Hamburg Hbf"
				shortName:  "Hamburg Hbf"
				isFeatured: true
			}
			"name:Hannover Hauptbahnhof": {
				name:       "Hannover Hbf"
				shortName:  "Hannover Hbf"
				isFeatured: false
			}
			"name:Köln Hbf": {
				name:       "Köln Hbf"
				shortName:  "Köln Hbf"
				isFeatured: true
			}
		}
		"de-vbb": {
			"de:11000:900100001": {
				name:       "Friedrichstraße"
				shortName:  "Friedrichstraße"
				isFeatured: true
			}
			"de:11000:900100003": {
				name:       "Alexanderplatz"
				shortName:  "Alexanderplatz"
				isFeatured: true
			}
		}
	}
	featuredTrips: [
		{origin: "DEBER-HBF", dest: "DEMUC-HBF"},
		{origin: "DEBER-HBF", dest: {feed: "de-fernverkehr", stop: "name:Hamburg Hbf Fernbahn"}},
		{origin: "DEBER-HBF", dest: "DEFRA-HBF"},
		{origin: "DEBER-HBF", dest: "DESXF-BER"},
	]
}
