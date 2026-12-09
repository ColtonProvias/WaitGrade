package regions

regions: "montreal": {
	"region": "montreal"
	"crosswalks": [
		{
			"code":       "CAMTR-GCT"
			"name":       "Gare Centrale / Bonaventure"
			"shortName":  "Gare Centrale"
			"city":       "Montreal, QC"
			"subtitle":   "REM Light Metro · STM Orange Line · exo Mont-Saint-Hilaire · Amtrak"
			"aliases":    ["gare-centrale", "montreal-central", "bonaventure", "montreal", "usamr-mtr"]
			"isFeatured": true
			"feedStops": {
				"rem":        "ST_GCT_1"
				"exo-trains": "MTL5B"
				"amtrak":     "MTR"
				"stm":        "STATION_M252"
			}
		},
		{
			"code":       "CAMTR-BRU"
			"name":       "Berri-UQAM"
			"city":       "Montreal, QC"
			"subtitle":   "STM Green, Orange & Yellow Lines Interchange"
			"aliases":    ["berri-uqam"]
			"isFeatured": true
			"feedStops": {
				"stm": "STATION_M146"
			}
		},
		{
			"code":       "CAMTR-LGR"
			"name":       "Lionel-Groulx"
			"city":       "Montreal, QC"
			"subtitle":   "STM Green & Orange Lines Cross-Platform Hub"
			"aliases":    ["lionel-groulx"]
			"isFeatured": true
			"feedStops": {
				"stm": "STATION_M132"
			}
		},
		{
			"code":       "CAMTR-JTL"
			"name":       "Jean-Talon"
			"city":       "Montreal, QC"
			"subtitle":   "STM Orange & Blue Lines"
			"aliases":    ["jean-talon"]
			"isFeatured": true
			"feedStops": {
				"stm": "STATION_M272"
			}
		},
		{
			"code":       "CAMTR-SNW"
			"name":       "Snowdon"
			"city":       "Montreal, QC"
			"subtitle":   "STM Orange & Blue Lines Cross-Platform Hub"
			"aliases":    ["snowdon"]
			"isFeatured": true
			"feedStops": {
				"stm": "STATION_M236"
			}
		},
		{
			"code":       "CAMTR-MCG"
			"name":       "McGill"
			"city":       "Montreal, QC"
			"subtitle":   "STM Green Line · REM Light Metro"
			"aliases":    ["mcgill"]
			"isFeatured": true
			"feedStops": {
				"stm": "STATION_M140"
				"rem": "ST_MCG_1"
			}
		},
		{
			"code":       "CAMTR-EDM"
			"name":       "Édouard-Montpetit"
			"city":       "Montreal, QC"
			"subtitle":   "STM Blue Line · REM Light Metro"
			"aliases":    ["edouard-montpetit"]
			"isFeatured": true
			"feedStops": {
				"stm": "STATION_M538"
				"rem": "ST_EDM_1"
			}
		},
		{
			"code":       "CAMTR-LAL"
			"name":       "Lucien-L'Allier"
			"city":       "Montreal, QC"
			"subtitle":   "STM Orange Line · exo Vaudreuil-Hudson, Saint-Jérôme & Candiac"
			"aliases":    ["lucien-lallier"]
			"isFeatured": true
			"feedStops": {
				"stm":        "STATION_M250"
				"exo-trains": "MTL3A"
			}
		},
		{
			"code":       "CAMTR-VND"
			"name":       "Vendôme"
			"city":       "Montreal, QC"
			"subtitle":   "STM Orange Line · exo Rail"
			"aliases":    ["vendome"]
			"isFeatured": true
			"feedStops": {
				"stm":        "STATION_M242"
				"exo-trains": "MTL2A"
			}
		},
		{
			"code":       "CAMTR-PRC"
			"name":       "Parc"
			"city":       "Montreal, QC"
			"subtitle":   "STM Blue Line · exo Saint-Jérôme"
			"aliases":    ["parc-montreal", "parc-exo"]
			"isFeatured": true
			"feedStops": {
				"stm":        "STATION_M544"
				"exo-trains": "MTL8B"
			}
		},
		{
			"code":       "CAMTR-SVE"
			"name":       "Sauvé"
			"city":       "Montreal, QC"
			"subtitle":   "STM Orange Line · exo Mascouche"
			"aliases":    ["sauve"]
			"isFeatured": true
			"feedStops": {
				"stm":        "STATION_M278"
				"exo-trains": "MTL58A"
			}
		},
		{
			"code":       "CAMTR-PIE"
			"name":       "Pie-IX"
			"city":       "Montreal, QC"
			"subtitle":   "STM Green Line · SRB Pie-IX BRT (439)"
			"aliases":    ["pie-ix", "srb-pie-ix"]
			"isFeatured": true
			"feedStops": {
				"stm": "STATION_M158"
			}
		},
		{
			"code":       "CAMTR-ANG"
			"name":       "Angrignon"
			"city":       "Montreal, QC"
			"subtitle":   "STM Green Line Western Terminus"
			"aliases":    ["angrignon"]
			"isFeatured": true
			"feedStops": {
				"stm": "STATION_M118"
			}
		},
		{
			"code":       "CAMTR-HBG"
			"name":       "Honoré-Beaugrand"
			"city":       "Montreal, QC"
			"subtitle":   "STM Green Line Eastern Terminus"
			"aliases":    ["honore-beaugrand"]
			"isFeatured": true
			"feedStops": {
				"stm": "STATION_M170"
			}
		},
		{
			"code":       "CAMTR-CTV"
			"name":       "Côte-Vertu"
			"city":       "Montreal, QC"
			"subtitle":   "STM Orange Line Western Terminus"
			"aliases":    ["cote-vertu"]
			"isFeatured": true
			"feedStops": {
				"stm": "STATION_M222"
			}
		},
		{
			"code":       "CALVL-CNC"
			"name":       "De la Concorde"
			"city":       "Laval, QC"
			"subtitle":   "STM Orange Line · exo Saint-Jérôme"
			"aliases":    ["de-la-concorde"]
			"isFeatured": true
			"feedStops": {
				"stm":        "STATION_M286"
				"exo-trains": "LVL24A"
			}
		},
		{
			"code":       "CALVL-MTM"
			"name":       "Montmorency"
			"city":       "Laval, QC"
			"subtitle":   "STM Orange Line Laval Terminus"
			"aliases":    ["montmorency"]
			"isFeatured": true
			"feedStops": {
				"stm": "STATION_M288"
			}
		},
		{
			"code":       "CALNG-LNG"
			"name":       "Longueuil–Université-de-Sherbrooke"
			"shortName":  "Longueuil"
			"city":       "Longueuil, QC"
			"subtitle":   "STM Yellow Line Terminus"
			"aliases":    ["longueuil"]
			"isFeatured": true
			"feedStops": {
				"stm": "STATION_M454"
			}
		},
		{
			"code":       "CABRS-BRS"
			"name":       "Brossard"
			"city":       "Brossard, QC"
			"subtitle":   "REM South Shore Terminus"
			"aliases":    ["brossard", "rem-brossard"]
			"isFeatured": true
			"feedStops": {
				"rem": "ST_RIV_1"
			}
		},
		{
			"code":       "CADMT-DMT"
			"name":       "Deux-Montagnes"
			"city":       "Deux-Montagnes, QC"
			"subtitle":   "REM North Shore Terminus"
			"aliases":    ["deux-montagnes", "rem-deux-montagnes"]
			"isFeatured": true
			"feedStops": {
				"rem": "ST_DEM_1"
			}
		},
		{
			"code":       "CAPCL-PTC"
			"name":       "Fairview-Pointe-Claire"
			"city":       "Pointe-Claire, QC"
			"subtitle":   "REM West Island"
			"aliases":    ["fairview-pointe-claire", "pointe-claire"]
			"isFeatured": false
			"feedStops": {
				"rem": "ST_PTC_1"
			}
		},
		{
			"code":       "CASAB-SAB"
			"name":       "Anse-à-l'Orme"
			"city":       "Sainte-Anne-de-Bellevue, QC"
			"subtitle":   "REM Anse-à-l'Orme Terminus"
			"aliases":    ["anse-a-lorme"]
			"isFeatured": true
			"feedStops": {
				"rem": "ST_SAB_1"
			}
		},
		{
			"code":       "CASLB-SLB"
			"name":       "Saint-Lambert"
			"city":       "Saint-Lambert, QC"
			"subtitle":   "exo Mont-Saint-Hilaire · Amtrak Adirondack"
			"aliases":    ["st-lambert", "saint-lambert", "usamr-slq"]
			"isFeatured": true
			"feedStops": {
				"exo-trains": "STL1B"
				"amtrak":     "SLQ"
			}
		},
		{
			"code":       "CAVDR-VDR"
			"name":       "Vaudreuil"
			"city":       "Vaudreuil-Dorion, QC"
			"subtitle":   "exo Vaudreuil-Hudson Terminus"
			"aliases":    ["vaudreuil"]
			"isFeatured": true
			"feedStops": {
				"exo-trains": "VAU8B"
			}
		},
		{
			"code":       "CAMSH-MSH"
			"name":       "Mont-Saint-Hilaire"
			"city":       "Mont-Saint-Hilaire, QC"
			"subtitle":   "exo Mont-Saint-Hilaire Terminus"
			"aliases":    ["mont-saint-hilaire"]
			"isFeatured": false
			"feedStops": {
				"exo-trains": "MSH1A"
			}
		},
		{
			"code":       "CACAN-CAN"
			"name":       "Candiac"
			"city":       "Candiac, QC"
			"subtitle":   "exo Candiac Terminus"
			"aliases":    ["candiac"]
			"isFeatured": false
			"feedStops": {
				"exo-trains": "CAN1A"
			}
		},
		{
			"code":       "CAMAS-MAS"
			"name":       "Mascouche"
			"city":       "Mascouche, QC"
			"subtitle":   "exo Mascouche Terminus"
			"aliases":    ["mascouche"]
			"isFeatured": false
			"feedStops": {
				"exo-trains": "MAS1A"
			}
		},
		{
			"code":       "CASJR-SJR"
			"name":       "Saint-Jérôme"
			"city":       "Saint-Jérôme, QC"
			"subtitle":   "exo Saint-Jérôme Terminus"
			"aliases":    ["saint-jerome"]
			"isFeatured": false
			"feedStops": {
				"exo-trains": "SJM1A"
			}
		},
	]
	"featuredTrips": [
		{
			"origin": "CAMTR-GCT"
			"dest":   "CABRS-BRS"
		},
		{
			"origin": "CAMTR-GCT"
			"dest":   "CADMT-DMT"
		},
		{
			"origin": "CAMTR-MCG"
			"dest":   "CASAB-SAB"
		},
		{
			"origin": "CAMTR-LGR"
			"dest":   "CAMTR-BRU"
		},
		{
			"origin": "CAMTR-BRU"
			"dest":   "CALNG-LNG"
		},
		{
			"origin": "CAMTR-CTV"
			"dest":   "CALVL-MTM"
		},
		{
			"origin": "CAMTR-SNW"
			"dest":   "CAMTR-JTL"
		},
		{
			"origin": "CAMTR-ANG"
			"dest":   "CAMTR-HBG"
		},
		{
			"origin": "CAMTR-LAL"
			"dest":   "CAVDR-VDR"
		},
		{
			"origin": "CAMTR-GCT"
			"dest":   "CAMSH-MSH"
		},
	]
}
