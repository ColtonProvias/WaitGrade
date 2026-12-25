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
				"de-fernverkehr": "4030"
				"de-vbb":         "de:11000:900003201"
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
				"de-fernverkehr": "8fzi"
				"de-vbb":         "de:11000:900058101"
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
				"de-fernverkehr": "8fel"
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
				"de-fernverkehr": "xwp"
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
				"de-fernverkehr": "egp2"
				"de-vbb":         "de:11000:900007102"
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
				"de-fernverkehr": "a5sh"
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
				"de-fernverkehr": "94xf"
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
				"de-fernverkehr": "85v"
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
				"de-fernverkehr": "76xp"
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
				"de-fernverkehr": "11vv"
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
				"de-fernverkehr": "2or8"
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
				"de-fernverkehr": "d57m"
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
				"de-fernverkehr": "1zgn"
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
				"de-fernverkehr": "fzt"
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
				"de-fernverkehr": "5vql"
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
				"de-fernverkehr": "ax7r"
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
