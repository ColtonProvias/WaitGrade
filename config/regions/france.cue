package regions

regions: france: {
	crosswalks: [
		{
			code:       "FRPAR-GDL"
			name:       "Paris Gare de Lyon"
			shortName:  "Gare de Lyon"
			city:       "Paris, France"
			aliases:    ["gare de lyon", "paris gare de lyon"]
			isFeatured: true
			feedStops: {
				"fr-sncf": "StopArea:OCE87686006"
				"fr-idfm": "IDFM:73626"
				"ch-sbb":  "Parent8768600"
			}
		},
		{
			code:       "FRPAR-GDN"
			name:       "Paris Gare du Nord"
			shortName:  "Gare du Nord"
			city:       "Paris, France"
			aliases:    ["gare du nord", "paris gare du nord"]
			isFeatured: true
			feedStops: {
				"fr-sncf":        "StopArea:OCE87271007"
				"fr-idfm":        "IDFM:71410"
				"de-fernverkehr": "name:Paris Nord"
			}
		},
		{
			code:       "FRPAR-MTP"
			name:       "Paris Montparnasse"
			shortName:  "Montparnasse"
			city:       "Paris, France"
			aliases:    ["montparnasse", "gare montparnasse", "paris montparnasse"]
			isFeatured: true
			feedStops: {
				"fr-sncf": "StopArea:OCE87391003"
				"fr-idfm": "IDFM:71139"
			}
		},
		{
			code:       "FRPAR-EST"
			name:       "Paris Gare de l'Est"
			shortName:  "Gare de l'Est"
			city:       "Paris, France"
			aliases:    ["gare de l'est", "paris est"]
			isFeatured: true
			feedStops: {
				"fr-sncf":        "StopArea:OCE87113001"
				"fr-idfm":        "IDFM:71359"
				"ch-sbb":         "Parent8711300"
				"de-fernverkehr": "name:Paris Est"
			}
		},
		{
			code:       "FRPAR-SLZ"
			name:       "Paris Saint-Lazare"
			shortName:  "Saint-Lazare"
			city:       "Paris, France"
			aliases:    ["saint-lazare", "gare saint-lazare", "paris saint-lazare"]
			isFeatured: true
			feedStops: {
				"fr-sncf": "StopArea:OCE87384008"
				"fr-idfm": "IDFM:71370"
			}
		},
		{
			code:       "FRCDG-T2"
			name:       "Aéroport CDG 2 TGV"
			shortName:  "CDG Airport"
			city:       "Roissy-en-France, France"
			aliases:    ["cdg", "charles de gaulle airport", "cdg tgv"]
			isFeatured: true
			feedStops: {
				"fr-idfm": "IDFM:73699"
				"fr-sncf": "StopArea:OCE87271494"
				"ch-sbb":  "Parent8727149"
			}
		},
		{
			code:       "FRLYO-LPD"
			name:       "Lyon Part-Dieu"
			shortName:  "Lyon Part-Dieu"
			city:       "Lyon, France"
			aliases:    ["lyon part dieu", "lyon part-dieu"]
			isFeatured: true
			feedStops: {
				"fr-sncf":        "StopArea:OCE87723197"
				"ch-sbb":         "Parent8772319"
				"de-fernverkehr": "name:Lyon Part Dieu"
			}
		},
		{
			code:       "FRMRS-MSC"
			name:       "Marseille Saint-Charles"
			shortName:  "Marseille St-Charles"
			city:       "Marseille, France"
			aliases:    ["marseille saint-charles", "saint-charles"]
			isFeatured: true
			feedStops: {
				"fr-sncf":        "StopArea:OCE87751008"
				"ch-sbb":         "Parent8775100"
				"de-fernverkehr": "name:Marseille-St-Charles"
			}
		},
		{
			code:       "FRBOD-BSJ"
			name:       "Bordeaux Saint-Jean"
			shortName:  "Bordeaux St-Jean"
			city:       "Bordeaux, France"
			aliases:    ["bordeaux saint-jean"]
			isFeatured: false
			feedStops: {
				"fr-sncf": "StopArea:OCE87581009"
				"ch-sbb":  "Parent8758100"
			}
		},
		{
			code:       "FRLIL-LEU"
			name:       "Lille Europe"
			shortName:  "Lille Europe"
			city:       "Lille, France"
			aliases:    ["lille europe"]
			isFeatured: false
			feedStops: {
				"fr-sncf": "StopArea:OCE87223263"
				"ch-sbb":  "Parent8722326"
			}
		},
		{
			code:       "FRSXB-STR"
			name:       "Strasbourg"
			shortName:  "Strasbourg"
			city:       "Strasbourg, France"
			aliases:    ["gare de strasbourg", "strasbourg ville"]
			isFeatured: false
			feedStops: {
				"fr-sncf":        "StopArea:OCE87212027"
				"ch-sbb":         "Parent8721202"
				"de-fernverkehr": "name:Strasbourg"
			}
		},
	]
	stationOverrides: {
		"fr-idfm": {
			"IDFM:474151": {
				name:       "Châtelet – Les Halles"
				shortName:  "Châtelet"
				isFeatured: true
			}
			"IDFM:71337": {
				name:       "Opéra"
				shortName:  "Opéra"
				isFeatured: false
			}
			"IDFM:71517": {
				name:       "La Défense"
				shortName:  "La Défense"
				isFeatured: true
			}
			"IDFM:71673": {
				name:       "Nation"
				shortName:  "Nation"
				isFeatured: false
			}
		}
	}
	featuredTrips: [
		{origin: "FRPAR-GDL", dest: "FRLYO-LPD"},
		{origin: "FRPAR-GDL", dest: "FRMRS-MSC"},
		{origin: {feed: "fr-idfm", stop: "IDFM:474151"}, dest: {feed: "fr-idfm", stop: "IDFM:71517"}},
		{origin: "FRPAR-GDN", dest: "FRCDG-T2"},
	]
}
