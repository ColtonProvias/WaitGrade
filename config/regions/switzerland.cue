package regions

regions: switzerland: {
	crosswalks: [
		{
			code:       "CHZRH-HB"
			name:       "Zürich HB"
			shortName:  "Zürich HB"
			city:       "Zurich, Switzerland"
			aliases:    ["zurich hb", "zürich hb", "zuerich hb", "zurich main"]
			isFeatured: true
			feedStops: {
				"ch-sbb":         "Parentch:1:sloid:3000"
				"fr-sncf":        "StopArea:OCE85030007"
				"de-fernverkehr": "name:Zürich HB"
			}
		},
		{
			code:       "CHZRH-ZFH"
			name:       "Zürich Flughafen"
			shortName:  "Zürich Airport"
			city:       "Zurich, Switzerland"
			aliases:    ["zurich airport", "zürich flughafen", "zrh airport"]
			isFeatured: true
			feedStops: {
				"ch-sbb":         "Parentch:1:sloid:3016"
				"de-fernverkehr": "name:Zürich Flughafen"
			}
		},
		{
			code:       "CHBRN-BRN"
			name:       "Bern"
			shortName:  "Bern"
			city:       "Bern, Switzerland"
			aliases:    ["bern hb", "berne", "bern bahnhof"]
			isFeatured: true
			feedStops: {
				"ch-sbb":         "Parentch:1:sloid:7000"
				"fr-sncf":        "StopArea:OCE85070003"
				"de-fernverkehr": "name:Bern"
			}
		},
		{
			code:       "CHBSL-SBB"
			name:       "Basel SBB"
			shortName:  "Basel SBB"
			city:       "Basel, Switzerland"
			aliases:    ["basel sbb", "bale sbb"]
			isFeatured: true
			feedStops: {
				"ch-sbb":         "Parentch:1:sloid:10"
				"fr-sncf":        "StopArea:OCE85000109"
				"de-fernverkehr": "name:Basel SBB"
			}
		},
		{
			code:       "CHGVA-GVA"
			name:       "Genève"
			shortName:  "Genève"
			city:       "Geneva, Switzerland"
			aliases:    ["geneve cornavin", "genève", "geneva main"]
			isFeatured: true
			feedStops: {
				"ch-sbb":  "Parentch:1:sloid:1008"
				"fr-sncf": "StopArea:OCE85010082"
			}
		},
		{
			code:       "CHGVA-AIR"
			name:       "Genève-Aéroport"
			shortName:  "Genève Airport"
			city:       "Geneva, Switzerland"
			aliases:    ["geneva airport", "genève-aéroport", "gva airport"]
			isFeatured: false
			feedStops: {
				"ch-sbb":  "Parentch:1:sloid:1026"
				"fr-sncf": "StopArea:OCE85010264"
			}
		},
		{
			code:       "CHQLS-LSN"
			name:       "Lausanne"
			shortName:  "Lausanne"
			city:       "Lausanne, Switzerland"
			aliases:    ["lausanne gare", "gare de lausanne"]
			isFeatured: true
			feedStops: {
				"ch-sbb":  "Parentch:1:sloid:1120"
				"fr-sncf": "StopArea:OCE85011205"
			}
		},
		{
			code:       "CHZWN-WIN"
			name:       "Winterthur"
			shortName:  "Winterthur"
			city:       "Winterthur, Switzerland"
			aliases:    ["winterthur bahnhof"]
			isFeatured: false
			feedStops: {
				"ch-sbb":         "Parentch:1:sloid:6000"
				"de-fernverkehr": "name:Winterthur"
			}
		},
		{
			code:       "CHQGL-STG"
			name:       "St. Gallen"
			shortName:  "St. Gallen"
			city:       "St. Gallen, Switzerland"
			aliases:    ["st. gallen bahnhof", "st gallen"]
			isFeatured: false
			feedStops: {
				"ch-sbb":         "Parentch:1:sloid:6302"
				"de-fernverkehr": "name:St. Gallen(CH)"
			}
		},
		{
			code:       "CHLUG-LUG"
			name:       "Lugano"
			shortName:  "Lugano"
			city:       "Lugano, Switzerland"
			aliases:    ["lugano stazione"]
			isFeatured: false
			feedStops: {
				"ch-sbb":         "Parentch:1:sloid:5300"
				"de-fernverkehr": "name:Lugano"
			}
		},
	]
	stationOverrides: {
		"ch-sbb": {
			"Parentch:1:sloid:5000": {
				name:       "Luzern"
				shortName:  "Luzern"
				isFeatured: false
			}
		}
	}
	featuredTrips: [
		{origin: "CHZRH-HB", dest: "CHBRN-BRN"},
		{origin: "CHZRH-HB", dest: "CHBSL-SBB"},
		{origin: "CHGVA-GVA", dest: "CHQLS-LSN"},
		{origin: "CHZRH-HB", dest: "CHZRH-ZFH"},
	]
}
