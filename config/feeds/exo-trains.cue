package feeds

feeds: "exo-trains": {
	"agency":                "exo-trains"
	"url":                   "https://files.mobilitydatabase.org/mdb-748/latest.zip"
	"name":                  "exo Trains"
	"mode":                  "RAIL"
	"region":                "montreal"
	"defaultCity":           "Montreal, QC"
	"tzOffsetMin":           -300
	"codePrefix":            "EX"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": false
	"mergeDirectionalStops": true
	"websiteUrl":            "https://exo.quebec/en"
	"license": {
		"name": "exo Open Data Licence (CC BY 4.0)"
		"url":  "https://exo.quebec/en/about/open-data"
		"spdx": "CC-BY-4.0"
	}
	"attributionText":    "Schedule data provided by exo via Mobility Database."
	"requiredDisclaimer": "WaitGrade is an independent project and is not affiliated with, sponsored by, or endorsed by exo or ARTM. Schedule data is provided 'as is' without warranty."
	"hostProvider":       "Mobility Database"
	"feedKind":           "gtfs-static-regular"
	"coverage": {
		"includedSummary":  "All five exo commuter rail lines (Vaudreuil–Hudson, Saint-Jérôme, Mont-Saint-Hilaire, Candiac, Mascouche)."
		"excludedSummary":  "exo suburban local and express bus networks."
		"excludesLocalBus": true
	}
	"stopMerges": [
		{
			"target":  "MTL5B"
			"name":    "Gare Centrale"
			"aliases": ["MTL5D"]
		},
		{
			"target":  "MTL3A"
			"name":    "Gare Lucien-L'Allier"
			"aliases": ["MTL3C"]
		},
		{
			"target":  "MTL2A"
			"name":    "Gare Vendôme"
			"aliases": ["MTL2C"]
		},
		{
			"target":  "MTL8B"
			"name":    "Gare Parc"
			"aliases": ["MTL8D"]
		},
		{
			"target":  "MTL58A"
			"name":    "Gare Sauvé"
			"aliases": ["MTL58C"]
		},
		{
			"target":  "MTL1A"
			"name":    "Gare Montréal-Ouest"
			"aliases": ["MTL1C"]
		},
		{
			"target":  "LVL24A"
			"name":    "Gare De la Concorde"
			"aliases": ["LVL24C"]
		},
		{
			"target":  "STL1B"
			"name":    "Gare Saint-Lambert"
			"aliases": ["STL1D"]
		},
		{
			"target":  "DVL2B"
			"name":    "Gare Dorval"
			"aliases": ["DVL2D"]
		},
		{
			"target":  "VAU8B"
			"name":    "Gare Vaudreuil"
			"aliases": ["VAU8D"]
		},
		{
			"target":  "CAN1A"
			"name":    "Gare Candiac"
			"aliases": ["CAN1C"]
		},
		{
			"target":  "MSH1A"
			"name":    "Gare Mont-Saint-Hilaire"
			"aliases": ["MSH1C"]
		},
		{
			"target":  "MAS1A"
			"name":    "Gare Mascouche"
			"aliases": ["MAS1C"]
		},
		{
			"target":  "SJM1A"
			"name":    "Gare Saint-Jérôme"
			"aliases": ["SJM1C"]
		},
	]
	"stopCities": {
		"STH3D":  "Longueuil, QC"
		"STB2D":  "Saint-Bruno-de-Montarville, QC"
		"SBA2D":  "Saint-Basile-le-Grand, QC"
		"MMS1D":  "McMasterville, QC"
		"LVL22C": "Laval, QC"
		"LVL4C":  "Laval, QC"
		"ROS2C":  "Rosemère, QC"
		"STR4D":  "Sainte-Thérèse, QC"
		"BLA1C":  "Blainville, QC"
		"MIR1C":  "Mirabel, QC"
		"DVL1D":  "Dorval, QC"
		"PCL1D":  "Pointe-Claire, QC"
		"PCL2D":  "Pointe-Claire, QC"
		"PCL3D":  "Pointe-Claire, QC"
		"BEA1D":  "Beaconsfield, QC"
		"BEA2D":  "Beaconsfield, QC"
		"BUR1D":  "Baie-d'Urfé, QC"
		"SAB1D":  "Sainte-Anne-de-Bellevue, QC"
		"LIP1D":  "L'Île-Perrot, QC"
		"TVA1B":  "Pincourt, QC"
		"TVA1D":  "Pincourt, QC"
		"VAU1D":  "Vaudreuil-Dorion, QC"
		"HUD1D":  "Hudson, QC"
		"SCS1C":  "Saint-Constant, QC"
		"SCS2A":  "Sainte-Catherine, QC"
		"SCS2C":  "Sainte-Catherine, QC"
		"DEL1C":  "Delson, QC"
		"LCN1C":  "Terrebonne, QC"
		"LEG1C":  "Repentigny, QC"
	}
}
