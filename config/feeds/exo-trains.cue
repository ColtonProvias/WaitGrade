package feeds

feeds: "exo-trains": {
	"id":                    "exo-trains"
	"file":                  "exo-trains.zip"
	"url":                   "https://files.mobilitydatabase.org/mdb-748/latest.zip"
	"name":                  "exo Trains"
	"mode":                  "RAIL"
	"region":                "montreal"
	"defaultCity":           "Montreal, QC"
	"defaultLocode":         "CAMTR"
	"tzOffsetMin":           -300
	"codePrefix":            "EX"
	"railOnly":              true
	"autoIndexRail":         true
	"defaultAllowTransfers": false
	"mergeDirectionalStops": true
	"agencyName":            "exo (Autorité régionale de transport métropolitain)"
	"websiteUrl":            "https://exo.quebec/en"
	"agencyUrl":             "https://exo.quebec/"
	"termsUrl":              "https://exo.quebec/en/about/open-data"
	"licenseName":           "exo Open Data Licence (CC BY 4.0)"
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
		"STL1B":  "Saint-Lambert, QC"
		"STH3B":  "Longueuil, QC"
		"STH3D":  "Longueuil, QC"
		"STB2B":  "Saint-Bruno-de-Montarville, QC"
		"STB2D":  "Saint-Bruno-de-Montarville, QC"
		"SBA2B":  "Saint-Basile-le-Grand, QC"
		"SBA2D":  "Saint-Basile-le-Grand, QC"
		"MMS1B":  "McMasterville, QC"
		"MMS1D":  "McMasterville, QC"
		"MSH1A":  "Mont-Saint-Hilaire, QC"
		"LVL24A": "Laval, QC"
		"LVL22A": "Laval, QC"
		"LVL22C": "Laval, QC"
		"LVL4A":  "Laval, QC"
		"LVL4C":  "Laval, QC"
		"ROS2A":  "Rosemère, QC"
		"ROS2C":  "Rosemère, QC"
		"STR4B":  "Sainte-Thérèse, QC"
		"STR4D":  "Sainte-Thérèse, QC"
		"BLA1A":  "Blainville, QC"
		"BLA1C":  "Blainville, QC"
		"MIR1A":  "Mirabel, QC"
		"MIR1C":  "Mirabel, QC"
		"SJM1A":  "Saint-Jérôme, QC"
		"DVL1B":  "Dorval, QC"
		"DVL1D":  "Dorval, QC"
		"DVL2B":  "Dorval, QC"
		"PCL1B":  "Pointe-Claire, QC"
		"PCL1D":  "Pointe-Claire, QC"
		"PCL2B":  "Pointe-Claire, QC"
		"PCL2D":  "Pointe-Claire, QC"
		"PCL3B":  "Pointe-Claire, QC"
		"PCL3D":  "Pointe-Claire, QC"
		"BEA1B":  "Beaconsfield, QC"
		"BEA1D":  "Beaconsfield, QC"
		"BEA2B":  "Beaconsfield, QC"
		"BEA2D":  "Beaconsfield, QC"
		"BUR1B":  "Baie-d'Urfé, QC"
		"BUR1D":  "Baie-d'Urfé, QC"
		"SAB1B":  "Sainte-Anne-de-Bellevue, QC"
		"SAB1D":  "Sainte-Anne-de-Bellevue, QC"
		"LIP1B":  "L'Île-Perrot, QC"
		"LIP1D":  "L'Île-Perrot, QC"
		"TVA1B":  "Pincourt, QC"
		"TVA1D":  "Pincourt, QC"
		"VAU1B":  "Vaudreuil-Dorion, QC"
		"VAU1D":  "Vaudreuil-Dorion, QC"
		"VAU8B":  "Vaudreuil-Dorion, QC"
		"HUD1B":  "Hudson, QC"
		"HUD1D":  "Hudson, QC"
		"SCS1A":  "Saint-Constant, QC"
		"SCS1C":  "Saint-Constant, QC"
		"SCS2A":  "Sainte-Catherine, QC"
		"SCS2C":  "Sainte-Catherine, QC"
		"DEL1A":  "Delson, QC"
		"DEL1C":  "Delson, QC"
		"CAN1A":  "Candiac, QC"
		"LCN1A":  "Terrebonne, QC"
		"LCN1C":  "Terrebonne, QC"
		"LEG1A":  "Repentigny, QC"
		"LEG1C":  "Repentigny, QC"
		"MAS1A":  "Mascouche, QC"
	}
}
