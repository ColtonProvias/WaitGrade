package regions

regions: "germany": {
	region: "germany"
	crosswalks: [
		{
			code:       "DEBER-HBF"
			name:       "Berlin Hauptbahnhof"
			shortName:  "Berlin Hbf"
			city:       "Berlin, Germany"
			isFeatured: true
			aliases:    ["berlin hbf", "berlin hauptbahnhof"]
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
			isFeatured: true
			aliases:    ["berlin sudkreuz", "berlin südkreuz", "suedkreuz"]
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
			isFeatured: false
			aliases:    ["berlin ostbahnhof"]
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
			isFeatured: true
			aliases:    ["berlin ostkreuz", "ostkreuz"]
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
			isFeatured: false
			aliases:    ["berlin gesundbrunnen", "gesundbrunnen"]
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
			isFeatured: false
			aliases:    ["berlin spandau", "spandau bhf"]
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
			isFeatured: false
			aliases:    ["zoologischer garten", "bahnhof zoo"]
			feedStops: {
				"de-fernverkehr": "name:S+U Zoologischer Garten Bhf (Berlin)"
				"de-vbb":         "de:11000:900023201"
			}
		},
		{
			code:       "DEBER-ALX"
			name:       "Alexanderplatz"
			shortName:  "Alexanderplatz"
			city:       "Berlin, Germany"
			isFeatured: true
			aliases:    ["alexanderplatz", "alex berlin"]
			feedStops: {
				"de-vbb": "de:11000:900100003"
			}
		},
		{
			code:       "DEBER-FRS"
			name:       "Friedrichstraße"
			shortName:  "Friedrichstraße"
			city:       "Berlin, Germany"
			isFeatured: true
			aliases:    ["friedrichstrasse", "friedrichstraße"]
			feedStops: {
				"de-vbb": "de:11000:900100001"
			}
		},
		{
			code:       "DEPOT-HBF"
			name:       "Potsdam Hauptbahnhof"
			shortName:  "Potsdam Hbf"
			city:       "Potsdam, Germany"
			isFeatured: false
			aliases:    ["potsdam hbf", "potsdam hauptbahnhof"]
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
			isFeatured: true
			aliases:    ["flughafen ber", "berlin airport", "ber airport"]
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
			isFeatured: true
			aliases:    ["munich hbf", "münchen hbf", "muenchen hbf"]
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
			isFeatured: true
			aliases:    ["frankfurt hbf", "frankfurt main hbf"]
			feedStops: {
				"de-fernverkehr": "name:Frankfurt (Main) Hauptbahnhof"
				"fr-sncf":        "StopArea:OCE80110684"
			}
		},
		{
			code:       "DEHAM-HBF"
			name:       "Hamburg Hbf"
			shortName:  "Hamburg Hbf"
			city:       "Hamburg, Germany"
			isFeatured: true
			aliases:    ["hamburg hbf", "hamburg hauptbahnhof"]
			feedStops: {
				"de-fernverkehr": "name:Hamburg Hbf Fernbahn"
			}
		},
		{
			code:       "DECGN-HBF"
			name:       "Köln Hbf"
			shortName:  "Köln Hbf"
			city:       "Cologne, Germany"
			isFeatured: true
			aliases:    ["cologne hbf", "köln hbf", "koeln hbf"]
			feedStops: {
				"de-fernverkehr": "name:Köln Hbf"
			}
		},
		{
			code:       "DEHAJ-HBF"
			name:       "Hannover Hbf"
			shortName:  "Hannover Hbf"
			city:       "Hanover, Germany"
			isFeatured: false
			aliases:    ["hannover hbf", "hanover hbf"]
			feedStops: {
				"de-fernverkehr": "name:Hannover Hauptbahnhof"
			}
		},
		{
			code:       "DELEJ-HBF"
			name:       "Leipzig Hbf"
			shortName:  "Leipzig Hbf"
			city:       "Leipzig, Germany"
			isFeatured: false
			aliases:    ["leipzig hbf", "leipzig hauptbahnhof"]
			feedStops: {
				"de-fernverkehr": "name:Leipzig Hbf"
				"de-vbb": ["de:14713:8010205", "de:14713:8098205"]
			}
		},
		{
			code:       "DEDUS-HBF"
			name:       "Düsseldorf Hbf"
			shortName:  "Düsseldorf Hbf"
			city:       "Düsseldorf, Germany"
			isFeatured: false
			aliases:    ["dusseldorf hbf", "düsseldorf hbf"]
			feedStops: {
				"de-fernverkehr": "name:Düsseldorf Hbf"
			}
		},
		{
			code:       "DESTR-HBF"
			name:       "Stuttgart Hbf"
			shortName:  "Stuttgart Hbf"
			city:       "Stuttgart, Germany"
			isFeatured: false
			aliases:    ["stuttgart hbf", "stuttgart hauptbahnhof"]
			feedStops: {
				"ch-sbb":  "Parent8029034"
				"fr-sncf": "StopArea:OCE80290346"
			}
		},
	]
	featuredTrips: [
		{origin: "DEBER-HBF", dest: "DEMUC-HBF"},
		{origin: "DEBER-HBF", dest: "DEHAM-HBF"},
		{origin: "DEBER-HBF", dest: "DEFRA-HBF"},
		{origin: "DEBER-HBF", dest: "DESXF-BER"},
	]
}
