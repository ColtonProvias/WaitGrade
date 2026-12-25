package regions

regions: "switzerland": {
	region: "switzerland"
	crosswalks: [
		{
			code:       "CHZRH-HB"
			name:       "Zürich HB"
			shortName:  "Zürich HB"
			city:       "Zurich, Switzerland"
			isFeatured: true
			aliases:    ["zurich hb", "zürich hb", "zuerich hb", "zurich main"]
			feedStops: {
				"ch-sbb": "Parentch:1:sloid:3000"
			}
		},
		{
			code:       "CHZRH-ZFH"
			name:       "Zürich Flughafen"
			shortName:  "Zürich Airport"
			city:       "Zurich, Switzerland"
			isFeatured: true
			aliases:    ["zurich airport", "zürich flughafen", "zrh airport"]
			feedStops: {
				"ch-sbb": "Parentch:1:sloid:3016"
			}
		},
		{
			code:       "CHBRN-BRN"
			name:       "Bern"
			shortName:  "Bern"
			city:       "Bern, Switzerland"
			isFeatured: true
			aliases:    ["bern hb", "berne", "bern bahnhof"]
			feedStops: {
				"ch-sbb": "Parentch:1:sloid:7000"
			}
		},
		{
			code:       "CHBSL-SBB"
			name:       "Basel SBB"
			shortName:  "Basel SBB"
			city:       "Basel, Switzerland"
			isFeatured: true
			aliases:    ["basel sbb", "bale sbb"]
			feedStops: {
				"ch-sbb": "Parentch:1:sloid:10"
			}
		},
		{
			code:       "CHGVA-GVA"
			name:       "Genève"
			shortName:  "Genève"
			city:       "Geneva, Switzerland"
			isFeatured: true
			aliases:    ["geneve cornavin", "genève", "geneva main"]
			feedStops: {
				"ch-sbb": "Parentch:1:sloid:1008"
			}
		},
		{
			code:       "CHGVA-AIR"
			name:       "Genève-Aéroport"
			shortName:  "Genève Airport"
			city:       "Geneva, Switzerland"
			isFeatured: false
			aliases:    ["geneva airport", "genève-aéroport", "gva airport"]
			feedStops: {
				"ch-sbb": "Parentch:1:sloid:1026"
			}
		},
		{
			code:       "CHQLS-LSN"
			name:       "Lausanne"
			shortName:  "Lausanne"
			city:       "Lausanne, Switzerland"
			isFeatured: true
			aliases:    ["lausanne gare", "gare de lausanne"]
			feedStops: {
				"ch-sbb": "Parentch:1:sloid:1120"
			}
		},
		{
			code:       "CHLZN-LZN"
			name:       "Luzern"
			shortName:  "Luzern"
			city:       "Lucerne, Switzerland"
			isFeatured: false
			aliases:    ["luzern bahnhof", "lucerne station"]
			feedStops: {
				"ch-sbb": "Parentch:1:sloid:5000"
			}
		},
		{
			code:       "CHZWN-WIN"
			name:       "Winterthur"
			shortName:  "Winterthur"
			city:       "Winterthur, Switzerland"
			isFeatured: false
			aliases:    ["winterthur bahnhof"]
			feedStops: {
				"ch-sbb": "Parentch:1:sloid:6000"
			}
		},
		{
			code:       "CHQGL-STG"
			name:       "St. Gallen"
			shortName:  "St. Gallen"
			city:       "St. Gallen, Switzerland"
			isFeatured: false
			aliases:    ["st. gallen bahnhof", "st gallen"]
			feedStops: {
				"ch-sbb": "Parentch:1:sloid:6302"
			}
		},
		{
			code:       "CHLUG-LUG"
			name:       "Lugano"
			shortName:  "Lugano"
			city:       "Lugano, Switzerland"
			isFeatured: false
			aliases:    ["lugano stazione"]
			feedStops: {
				"ch-sbb": "Parentch:1:sloid:5300"
			}
		},
	]
	featuredTrips: [
		{origin: "CHZRH-HB", dest: "CHBRN-BRN"},
		{origin: "CHZRH-HB", dest: "CHBSL-SBB"},
		{origin: "CHGVA-GVA", dest: "CHQLS-LSN"},
		{origin: "CHZRH-HB", dest: "CHZRH-ZFH"},
	]
}
