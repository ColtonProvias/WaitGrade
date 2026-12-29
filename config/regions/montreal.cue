package regions

regions: montreal: {
	crosswalks: [
		{
			code:       "CAMTR-GCT"
			name:       "Gare Centrale / Bonaventure"
			shortName:  "Gare Centrale"
			city:       "Montreal, QC"
			subtitle:   "REM Light Metro · STM Orange Line · exo Mont-Saint-Hilaire · Amtrak"
			aliases:    ["gare-centrale", "montreal-central", "bonaventure", "montreal", "usamr-mtr"]
			isFeatured: true
			feedStops: {
				rem:          "ST_GCT_1"
				"exo-trains": "MTL5B"
				amtrak:       "MTR"
				stm:          "STATION_M252"
			}
		},
		{
			code:       "CAMTR-MCG"
			name:       "McGill"
			city:       "Montreal, QC"
			subtitle:   "STM Green Line · REM Light Metro"
			aliases:    ["mcgill"]
			isFeatured: true
			feedStops: {
				stm: "STATION_M140"
				rem: "ST_MCG_1"
			}
		},
		{
			code:       "CAMTR-EDM"
			name:       "Édouard-Montpetit"
			city:       "Montreal, QC"
			subtitle:   "STM Blue Line · REM Light Metro"
			aliases:    ["edouard-montpetit"]
			isFeatured: true
			feedStops: {
				stm: "STATION_M538"
				rem: "ST_EDM_1"
			}
		},
		{
			code:       "CAMTR-LAL"
			name:       "Lucien-L'Allier"
			city:       "Montreal, QC"
			subtitle:   "STM Orange Line · exo Vaudreuil-Hudson, Saint-Jérôme & Candiac"
			aliases:    ["lucien-lallier"]
			isFeatured: true
			feedStops: {
				stm:          "STATION_M250"
				"exo-trains": "MTL3A"
			}
		},
		{
			code:       "CAMTR-VND"
			name:       "Vendôme"
			city:       "Montreal, QC"
			subtitle:   "STM Orange Line · exo Rail"
			aliases:    ["vendome"]
			isFeatured: true
			feedStops: {
				stm:          "STATION_M242"
				"exo-trains": "MTL2A"
			}
		},
		{
			code:       "CAMTR-PRC"
			name:       "Parc"
			city:       "Montreal, QC"
			subtitle:   "STM Blue Line · exo Saint-Jérôme"
			aliases:    ["parc-montreal", "parc-exo"]
			isFeatured: true
			feedStops: {
				stm:          "STATION_M544"
				"exo-trains": "MTL8B"
			}
		},
		{
			code:       "CAMTR-SVE"
			name:       "Sauvé"
			city:       "Montreal, QC"
			subtitle:   "STM Orange Line · exo Mascouche"
			aliases:    ["sauve"]
			isFeatured: true
			feedStops: {
				stm:          "STATION_M278"
				"exo-trains": "MTL58A"
			}
		},
		{
			code:       "CALVL-CNC"
			name:       "De la Concorde"
			city:       "Laval, QC"
			subtitle:   "STM Orange Line · exo Saint-Jérôme"
			aliases:    ["de-la-concorde"]
			isFeatured: true
			feedStops: {
				stm:          "STATION_M286"
				"exo-trains": "LVL24A"
			}
		},
		{
			code:       "CASLB-SLB"
			name:       "Saint-Lambert"
			city:       "Saint-Lambert, QC"
			subtitle:   "exo Mont-Saint-Hilaire · Amtrak Adirondack"
			aliases:    ["st-lambert", "saint-lambert", "usamr-slq"]
			isFeatured: true
			feedStops: {
				"exo-trains": "STL1B"
				amtrak:       "SLQ"
			}
		},
	]
	stationOverrides: {
		"exo-trains": {
			CAN1A: {
				name:       "Candiac"
				subtitle:   "exo Candiac Terminus"
				isFeatured: false
			}
			MAS1A: {
				name:       "Mascouche"
				subtitle:   "exo Mascouche Terminus"
				isFeatured: false
			}
			MSH1A: {
				name:       "Mont-Saint-Hilaire"
				subtitle:   "exo Mont-Saint-Hilaire Terminus"
				isFeatured: false
			}
			SJM1A: {
				name:       "Saint-Jérôme"
				subtitle:   "exo Saint-Jérôme Terminus"
				isFeatured: false
			}
			VAU8B: {
				name:       "Vaudreuil"
				subtitle:   "exo Vaudreuil-Hudson Terminus"
				isFeatured: true
			}
		}
		rem: {
			ST_DEM_1: {
				name:       "Deux-Montagnes"
				subtitle:   "REM North Shore Terminus"
				isFeatured: true
			}
			ST_PTC_1: {
				name:       "Fairview-Pointe-Claire"
				subtitle:   "REM West Island"
				isFeatured: false
			}
			ST_RIV_1: {
				name:       "Brossard"
				subtitle:   "REM South Shore Terminus"
				isFeatured: true
			}
			ST_SAB_1: {
				name:       "Anse-à-l'Orme"
				subtitle:   "REM Anse-à-l'Orme Terminus"
				isFeatured: true
			}
		}
		stm: {
			STATION_M118: {
				name:       "Angrignon"
				subtitle:   "STM Green Line Western Terminus"
				isFeatured: true
			}
			STATION_M132: {
				name:       "Lionel-Groulx"
				subtitle:   "STM Green & Orange Lines Cross-Platform Hub"
				isFeatured: true
			}
			STATION_M146: {
				name:       "Berri-UQAM"
				subtitle:   "STM Green, Orange & Yellow Lines Interchange"
				isFeatured: true
			}
			STATION_M158: {
				name:       "Pie-IX"
				subtitle:   "STM Green Line · SRB Pie-IX BRT (439)"
				isFeatured: true
			}
			STATION_M170: {
				name:       "Honoré-Beaugrand"
				subtitle:   "STM Green Line Eastern Terminus"
				isFeatured: true
			}
			STATION_M222: {
				name:       "Côte-Vertu"
				subtitle:   "STM Orange Line Western Terminus"
				isFeatured: true
			}
			STATION_M236: {
				name:       "Snowdon"
				subtitle:   "STM Orange & Blue Lines Cross-Platform Hub"
				isFeatured: true
			}
			STATION_M272: {
				name:       "Jean-Talon"
				subtitle:   "STM Orange & Blue Lines"
				isFeatured: true
			}
			STATION_M288: {
				name:       "Montmorency"
				subtitle:   "STM Orange Line Laval Terminus"
				isFeatured: true
			}
			STATION_M454: {
				name:       "Longueuil–Université-de-Sherbrooke"
				shortName:  "Longueuil"
				subtitle:   "STM Yellow Line Terminus"
				isFeatured: true
			}
		}
	}
	featuredTrips: [
		{origin: "CAMTR-GCT", dest: {feed: "rem", stop: "ST_RIV_1"}},
		{origin: "CAMTR-GCT", dest: {feed: "rem", stop: "ST_DEM_1"}},
		{origin: "CAMTR-MCG", dest: {feed: "rem", stop: "ST_SAB_1"}},
		{origin: {feed: "stm", stop: "STATION_M132"}, dest: {feed: "stm", stop: "STATION_M146"}},
		{origin: {feed: "stm", stop: "STATION_M146"}, dest: {feed: "stm", stop: "STATION_M454"}},
		{origin: {feed: "stm", stop: "STATION_M222"}, dest: {feed: "stm", stop: "STATION_M288"}},
		{origin: {feed: "stm", stop: "STATION_M236"}, dest: {feed: "stm", stop: "STATION_M272"}},
		{origin: {feed: "stm", stop: "STATION_M118"}, dest: {feed: "stm", stop: "STATION_M170"}},
		{origin: "CAMTR-LAL", dest: {feed: "exo-trains", stop: "VAU8B"}},
		{origin: "CAMTR-GCT", dest: {feed: "exo-trains", stop: "MSH1A"}},
	]
}
