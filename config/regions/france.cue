package regions

regions: "france": {
	region: "france"
	crosswalks: [
		{
			code:       "FRPAR-GDL"
			name:       "Paris Gare de Lyon"
			shortName:  "Gare de Lyon"
			city:       "Paris, France"
			isFeatured: true
			aliases:    ["gare de lyon", "paris gare de lyon"]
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
			isFeatured: true
			aliases:    ["gare du nord", "paris gare du nord"]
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
			isFeatured: true
			aliases:    ["montparnasse", "gare montparnasse", "paris montparnasse"]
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
			isFeatured: true
			aliases:    ["gare de l'est", "paris est"]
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
			isFeatured: true
			aliases:    ["saint-lazare", "gare saint-lazare", "paris saint-lazare"]
			feedStops: {
				"fr-sncf": "StopArea:OCE87384008"
				"fr-idfm": "IDFM:71370"
			}
		},
		{
			code:       "FRPAR-CHL"
			name:       "Châtelet – Les Halles"
			shortName:  "Châtelet"
			city:       "Paris, France"
			isFeatured: true
			aliases:    ["chatelet", "châtelet - les halles", "chatelet les halles"]
			feedStops: {
				"fr-idfm": "IDFM:474151"
			}
		},
		{
			code:       "FRPAR-DEF"
			name:       "La Défense"
			shortName:  "La Défense"
			city:       "Paris, France"
			isFeatured: true
			aliases:    ["la defense", "la défense"]
			feedStops: {
				"fr-idfm": "IDFM:71517"
			}
		},
		{
			code:       "FRPAR-NAT"
			name:       "Nation"
			shortName:  "Nation"
			city:       "Paris, France"
			isFeatured: false
			aliases:    ["nation paris"]
			feedStops: {
				"fr-idfm": "IDFM:71673"
			}
		},
		{
			code:       "FRPAR-OPR"
			name:       "Opéra"
			shortName:  "Opéra"
			city:       "Paris, France"
			isFeatured: false
			aliases:    ["opera paris", "opéra"]
			feedStops: {
				"fr-idfm": "IDFM:71337"
			}
		},
		{
			code:       "FRCDG-T2"
			name:       "Aéroport CDG 2 TGV"
			shortName:  "CDG Airport"
			city:       "Roissy-en-France, France"
			isFeatured: true
			aliases:    ["cdg", "charles de gaulle airport", "cdg tgv"]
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
			isFeatured: true
			aliases:    ["lyon part dieu", "lyon part-dieu"]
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
			isFeatured: true
			aliases:    ["marseille saint-charles", "saint-charles"]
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
			isFeatured: false
			aliases:    ["bordeaux saint-jean"]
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
			isFeatured: false
			aliases:    ["lille europe"]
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
			isFeatured: false
			aliases:    ["gare de strasbourg", "strasbourg ville"]
			feedStops: {
				"fr-sncf":        "StopArea:OCE87212027"
				"ch-sbb":         "Parent8721202"
				"de-fernverkehr": "name:Strasbourg"
			}
		},
	]
	featuredTrips: [
		{origin: "FRPAR-GDL", dest: "FRLYO-LPD"},
		{origin: "FRPAR-GDL", dest: "FRMRS-MSC"},
		{origin: "FRPAR-CHL", dest: "FRPAR-DEF"},
		{origin: "FRPAR-GDN", dest: "FRCDG-T2"},
	]
}
