package regions

regions: "bay-area": {
	"region": "bay-area"
	"crosswalks": [
		{
			"code":      "USSFO-MLBR"
			"name":      "Millbrae"
			"shortName": "MILLBRAE"
			"city":      "Millbrae, CA"
			"subtitle":  "BART & Caltrain Intermodal Hub"
			"aliases": [
				"millbrae",
				"mlbr",
				"place_mlbr",
			]
			"isFeatured": true
			"feedStops": {
				"bart":     "MLBR"
				"caltrain": "place_MLBR"
			}
		},
		{
			"code":      "USSFO-EMBR"
			"name":      "SF Embarcadero"
			"shortName": "EMBARCADERO"
			"city":      "San Francisco, CA"
			"subtitle":  "BART & Muni Metro Trunk"
			"aliases": [
				"sf-embarcadero",
				"embr",
			]
			"isFeatured": true
			"feedStops": {
				"bart": "EMBR"
				"muni": "7217"
			}
		},
		{
			"code": "USSFO-DALY"
			"name": "Daly City"
			"city": "Daly City, CA"
			"aliases": [
				"daly-city",
				"daly",
			]
			"isFeatured": true
			"feedStops": {
				"bart": "DALY"
			}
		},
		{
			"code":     "USSFO-SFO"
			"name":     "SFO Airport"
			"city":     "San Francisco, CA"
			"subtitle": "San Francisco International Airport"
			"aliases": [
				"sfo-airport",
				"sfo",
				"sfia",
			]
			"isFeatured": true
			"feedStops": {
				"bart": "SFIA"
			}
		},
		{
			"code":     "USOAK-12TH"
			"name":     "12th St Oakland"
			"city":     "Oakland, CA"
			"subtitle": "BART & AC Transit Tempo BRT"
			"aliases": [
				"12th-st-oakland",
				"12th",
			]
			"isFeatured": true
			"feedStops": {
				"bart":           "12TH"
				"ac-transit-brt": "6175"
			}
		},
		{
			"code":     "USRIC-RICH"
			"name":     "Richmond"
			"city":     "Richmond, CA"
			"subtitle": "BART & Amtrak Capitol Corridor / San Joaquins"
			"aliases": [
				"richmond",
				"rich",
			]
			"isFeatured": true
			"feedStops": {
				"bart":   "RICH"
				"amtrak": "RIC"
			}
		},
		{
			"code":     "USSJC-BERY"
			"name":     "Berryessa / North San Jose"
			"city":     "San Jose, CA"
			"subtitle": "BART & VTA Light Rail"
			"aliases": [
				"berryessa",
				"bery",
				"ps_berr",
				"ps_brrs",
			]
			"isFeatured": true
			"feedStops": {
				"bart": "BERY"
				"vta":  "PS_BRRS"
			}
		},
		{
			"code": "USANT-ANTC"
			"name": "Antioch"
			"city": "Antioch, CA"
			"aliases": [
				"antioch",
				"antc",
			]
			"isFeatured": true
			"feedStops": {
				"bart": "ANTC"
			}
		},
		{
			"code":      "USSFO-4THK"
			"name":      "San Francisco 4th & King"
			"shortName": "SAN FRANCISCO"
			"city":      "San Francisco, CA"
			"subtitle":  "Caltrain Terminus & Muni N/T"
			"aliases": [
				"san-francisco-4th-king",
				"san_francisco",
				"sf",
				"4thk",
			]
			"isFeatured": true
			"feedStops": {
				"caltrain": "san_francisco"
				"muni": [
					"7166",
					"5239",
				]
			}
		},
		{
			"code":     "USSFO-SBRN"
			"name":     "San Bruno"
			"city":     "San Bruno, CA"
			"subtitle": "BART & Caltrain"
			"aliases": [
				"san-bruno",
				"sbrn",
				"san_bruno",
			]
			"isFeatured": true
			"feedStops": {
				"bart":     "SBRN"
				"caltrain": "san_bruno"
			}
		},
		{
			"code":       "USSFO-BWAY"
			"name":       "Broadway*"
			"city":       "Burlingame, CA"
			"subtitle":   "Weekend-Only Caltrain Stop"
			"isFeatured": true
			"feedStops": {
				"caltrain": "broadway"
			}
		},
		{
			"code": "USSJC-PAO"
			"name": "Palo Alto"
			"city": "Palo Alto, CA"
			"aliases": [
				"palo-alto",
				"palo_alto",
			]
			"isFeatured": true
			"feedStops": {
				"caltrain": "palo_alto"
			}
		},
		{
			"code": "USSJC-SNV"
			"name": "Sunnyvale"
			"city": "Sunnyvale, CA"
			"aliases": [
				"sunnyvale"
			]
			"isFeatured": true
			"feedStops": {
				"caltrain": "sunnyvale"
			}
		},
		{
			"code":      "USSJC-DIR"
			"name":      "San Jose Diridon"
			"shortName": "SAN JOSE DIRIDON"
			"city":      "San Jose, CA"
			"subtitle":  "Caltrain, VTA, ACE Rail & Amtrak Hub"
			"aliases": [
				"san-jose-diridon",
				"sj_diridon",
				"ps_drdn",
				"ps_dird",
				"sjc",
			]
			"isFeatured": true
			"feedStops": {
				"caltrain": "sj_diridon"
				"vta":      "PS_DIRD"
				"ace-rail": "73752"
				"amtrak":   "SJC"
			}
		},
		{
			"code":     "USSJC-GLR"
			"name":     "Gilroy"
			"city":     "Gilroy, CA"
			"subtitle": "Caltrain South County"
			"aliases": [
				"gilroy",
				"ps_gilr",
			]
			"isFeatured": true
			"feedStops": {
				"caltrain": "gilroy"
			}
		},
		{
			"code":      "USSFO-WPRT"
			"name":      "West Portal"
			"shortName": "WEST PORTAL"
			"city":      "San Francisco, CA"
			"subtitle":  "Muni Metro Twin Peaks Hub"
			"aliases": [
				"west-portal",
			]
			"isFeatured": true
			"feedStops": {
				"muni": "6739"
			}
		},
		{
			"code":      "USSFO-LRK"
			"name":      "SMART Larkspur"
			"shortName": "LARKSPUR"
			"city":      "Larkspur, CA"
			"subtitle":  "SMART Sonoma–Marin Terminus"
			"aliases": [
				"smart-larkspur",
			]
			"isFeatured": true
			"feedStops": {
				"smart": "3478108"
			}
		},
		{
			"code":     "USSJC-SCC"
			"name":     "Santa Clara"
			"city":     "Santa Clara, CA"
			"subtitle": "Caltrain, ACE Rail & Amtrak Capitol Corridor"
			"aliases": [
				"santa-clara",
			]
			"feedStops": {
				"caltrain": "santa_clara"
				"ace-rail": "73722"
				"amtrak":   "SCC"
			}
		},
		{
			"code":     "USSJC-MTV"
			"name":     "Mountain View"
			"city":     "Mountain View, CA"
			"subtitle": "Caltrain & VTA Orange Line"
			"aliases": [
				"mountain-view"
			]
			"feedStops": {
				"caltrain": "mountain_view"
				"vta":      "PS_MVTC"
			}
		},
		{
			"code":     "USSJC-TAM"
			"name":     "Tamien"
			"city":     "San Jose, CA"
			"subtitle": "Caltrain & VTA Blue Line"
			"aliases": [
				"tamien"
			]
			"feedStops": {
				"caltrain": "tamien"
				"vta":      "PS_TAMN"
			}
		},
		{
			"code":     "USSJC-MLP"
			"name":     "Milpitas"
			"city":     "Milpitas, CA"
			"subtitle": "BART & VTA Orange Line"
			"aliases": [
				"milpitas"
			]
			"feedStops": {
				"bart": "MLPT"
				"vta":  "PS_MILP"
			}
		},
		{
			"code":     "USOAK-COLS"
			"name":     "Oakland Coliseum"
			"city":     "Oakland, CA"
			"subtitle": "BART & Amtrak Capitol Corridor"
			"aliases": [
				"oakland-coliseum"
			]
			"feedStops": {
				"bart":   "COLS"
				"amtrak": "OAC"
			}
		},
		{
			"code":     "USSFO-MONT"
			"name":     "Montgomery Street"
			"city":     "San Francisco, CA"
			"subtitle": "BART & Muni Metro"
			"aliases": [
				"montgomery-st"
			]
			"feedStops": {
				"bart": "MONT"
				"muni": "5731"
			}
		},
		{
			"code":     "USSFO-POWL"
			"name":     "Powell Street"
			"city":     "San Francisco, CA"
			"subtitle": "BART & Muni Metro"
			"aliases": [
				"powell-street"
			]
			"feedStops": {
				"bart": "POWL"
				"muni": "5417"
			}
		},
		{
			"code":     "USSFO-CIVC"
			"name":     "Civic Center / UN Plaza"
			"city":     "San Francisco, CA"
			"subtitle": "BART & Muni Metro"
			"aliases": [
				"civic-center-un-plaza"
			]
			"feedStops": {
				"bart": "CIVC"
				"muni": "5727"
			}
		},
		{
			"code":     "USSFO-BALB"
			"name":     "Balboa Park"
			"city":     "San Francisco, CA"
			"subtitle": "BART & Muni Metro"
			"aliases": [
				"balboa-park"
			]
			"feedStops": {
				"bart": "BALB"
				"muni": "5418"
			}
		},
		{
			"code":     "USSJC-WINC"
			"name":     "Winchester"
			"city":     "Campbell, CA"
			"subtitle": "VTA Green Line"
			"aliases": [
				"winchester",
				"ps_winc",
			]
			"feedStops": {
				"vta": "PS_WINC"
			}
		},
		{
			"code":     "USSJC-OLDI"
			"name":     "Old Ironsides"
			"city":     "Santa Clara, CA"
			"subtitle": "VTA Orange & Green Line"
			"aliases": [
				"old-ironsides",
				"ps_oldi",
			]
			"feedStops": {
				"vta": "PS_OLDI"
			}
		},
		{
			"code":     "USSJC-RDW"
			"name":     "Redwood City"
			"city":     "Redwood City, CA"
			"subtitle": "Caltrain"
			"aliases": [
				"redwood-city"
			]
			"feedStops": {
				"caltrain": "redwood_city"
			}
		},
		{
			"code":     "USSFO-HIL"
			"name":     "Hillsdale"
			"city":     "San Mateo, CA"
			"subtitle": "Caltrain"
			"aliases": [
				"hillsdale"
			]
			"feedStops": {
				"caltrain": "hillsdale"
			}
		},
		{
			"code":     "USSFO-SMT"
			"name":     "San Mateo"
			"city":     "San Mateo, CA"
			"subtitle": "Caltrain"
			"aliases": [
				"san-mateo"
			]
			"feedStops": {
				"caltrain": "san_mateo"
			}
		},
		{
			"code":     "USSFO-SRF"
			"name":     "SMART San Rafael"
			"city":     "San Rafael, CA"
			"subtitle": "SMART Train"
			"aliases": [
				"smart-san-rafael"
			]
			"feedStops": {
				"smart": "3478107"
			}
		},
		{
			"code":     "USSFO-SRS"
			"name":     "SMART Santa Rosa Downtown"
			"city":     "Santa Rosa, CA"
			"subtitle": "SMART Train"
			"aliases": [
				"smart-santa-rosa-downtown"
			]
			"feedStops": {
				"smart": "3478099"
			}
		},
		{
			"code":     "USSFO-STS"
			"name":     "SMART Sonoma County Airport"
			"city":     "Santa Rosa, CA"
			"subtitle": "SMART Train"
			"aliases": [
				"smart-sonoma-county-airport",
			]
			"feedStops": {
				"smart": "3478094"
			}
		},
		{
			"code":      "USSFO-FBRY"
			"name":      "San Francisco Ferry Building"
			"shortName": "FERRY BLDG"
			"city":      "San Francisco, CA"
			"subtitle":  "SF Bay Ferry & Golden Gate Ferry"
			"aliases": [
				"sf-ferry-building",
				"ferry-building",
			]
			"isFeatured": true
			"feedStops": {
				"sf-bay-ferry": "7201"
				"gg-ferry":     "SFFT"
			}
		},
		{
			"code":      "USOAK-JLS"
			"name":      "Oakland Jack London Square Ferry"
			"shortName": "JACK LONDON"
			"city":      "Oakland, CA"
			"subtitle":  "SF Bay Ferry"
			"aliases": [
				"jack-london-square-ferry",
			]
			"isFeatured": true
			"feedStops": {
				"sf-bay-ferry": "7209"
			}
		},
		{
			"code":     "USVJO-FBR"
			"name":     "Vallejo Ferry Terminal"
			"city":     "Vallejo, CA"
			"subtitle": "SF Bay Ferry"
			"aliases": [
				"vallejo-ferry",
			]
			"feedStops": {
				"sf-bay-ferry": "7212"
			}
		},
		{
			"code":     "USLRK-LFT"
			"name":     "Larkspur Ferry Terminal"
			"city":     "Larkspur, CA"
			"subtitle": "Golden Gate Ferry"
			"aliases": [
				"larkspur-ferry",
			]
			"feedStops": {
				"gg-ferry": "LFT"
			}
		},
		{
			"code":     "USSNL-SANL"
			"name":     "San Leandro"
			"city":     "San Leandro, CA"
			"subtitle": "BART & AC Transit Tempo BRT"
			"aliases": [
				"san-leandro",
			]
			"feedStops": {
				"bart":           "SANL"
				"ac-transit-brt": "6164"
			}
		},
		{
			"code":     "USOAK-19TH"
			"name":     "19th St Oakland / Uptown"
			"city":     "Oakland, CA"
			"subtitle": "BART & AC Transit Tempo BRT"
			"aliases": [
				"19th-st-oakland",
			]
			"feedStops": {
				"bart":           "19TH"
				"ac-transit-brt": "2488"
			}
		},
		{
			"code":     "USSFO-16TH"
			"name":     "16th St / Mission"
			"city":     "San Francisco, CA"
			"subtitle": "BART & Muni 49 Van Ness BRT"
			"aliases": [
				"16th-st-mission",
			]
			"feedStops": {
				"bart": "16TH"
				"muni": "5551"
			}
		},
		{
			"code":     "USSFO-24TH"
			"name":     "24th St / Mission"
			"city":     "San Francisco, CA"
			"subtitle": "BART & Muni 49 Van Ness BRT"
			"aliases": [
				"24th-st-mission",
			]
			"feedStops": {
				"bart": "24TH"
				"muni": "5565"
			}
		},
		{
			"code":     "USSFO-VAN"
			"name":     "Van Ness"
			"city":     "San Francisco, CA"
			"subtitle": "Muni Metro & 49 Van Ness BRT"
			"aliases": [
				"van-ness",
			]
			"feedStops": {
				"muni": "5419"
			}
		},
		{
			"code":     "USFMT-ACMT"
			"name":     "Fremont (Centerville)"
			"city":     "Fremont, CA"
			"subtitle": "ACE Rail & Amtrak Capitol Corridor"
			"aliases": [
				"fremont-ace",
			]
			"feedStops": {
				"ace-rail": "73368"
				"amtrak":   "FMT"
			}
		},
		{
			"code":     "USSCL-GAC"
			"name":     "Santa Clara – Great America"
			"city":     "Santa Clara, CA"
			"subtitle": "ACE Rail & Amtrak Capitol Corridor"
			"aliases": [
				"great-america-ace",
			]
			"feedStops": {
				"ace-rail": "73422"
				"amtrak":   "GAC"
			}
		},
		{
			"code":     "USSCK-ACE"
			"name":     "Stockton Cabral Station"
			"city":     "Stockton, CA"
			"subtitle": "ACE Rail Eastern Terminus"
			"aliases": [
				"stockton-cabral",
			]
			"feedStops": {
				"ace-rail": "73758"
			}
		},
		{
			"code":     "USPLS-ACE"
			"name":     "Pleasanton ACE"
			"city":     "Pleasanton, CA"
			"subtitle": "ACE Rail"
			"aliases": [
				"pleasanton-ace",
			]
			"feedStops": {
				"ace-rail": "73757"
			}
		},
	]
	"featuredTrips": [
		{
			"origin": "USSFO-EMBR"
			"dest":   "USSFO-DALY"
			"comparisons": [
				[
					"USSFO-MLBR",
					"USSFO-EMBR",
				],
				[
					"USSFO-MLBR",
					"USSJC-PAO",
				],
				[
					"USSFO-MLBR",
					"USSFO-BWAY",
				],
			]
		},
		{
			"origin": "USSFO-MLBR"
			"dest":   "USSJC-PAO"
			"comparisons": [
				[
					"USSFO-MLBR",
					"USSFO-EMBR",
				],
				[
					"USSFO-EMBR",
					"USSFO-DALY",
				],
				[
					"USSFO-MLBR",
					"USSFO-BWAY",
				],
			]
		},
		{
			"origin": "USSFO-MLBR"
			"dest":   "USSFO-EMBR"
		},
		{
			"origin": "USSFO-MLBR"
			"dest":   "USSFO-4THK"
		},
		{
			"origin": "USSFO-MLBR"
			"dest":   "USSFO-SFO"
		},
		{
			"origin": "USSFO-MLBR"
			"dest":   "USSFO-BWAY"
		},
		{
			"origin": "USSFO-MLBR"
			"dest":   "USSFO-DALY"
		},
		{
			"origin": "USSFO-MLBR"
			"dest":   "USSJC-DIR"
		},
		{
			"origin": "USSFO-MLBR"
			"dest":   "USOAK-12TH"
		},
		{
			"origin": "USSFO-EMBR"
			"dest":   "USOAK-12TH"
		},
		{
			"origin": "USSFO-EMBR"
			"dest":   "USSFO-MLBR"
		},
		{
			"origin": "USSFO-EMBR"
			"dest":   "USSJC-BERY"
		},
		{
			"origin": "USSFO-EMBR"
			"dest":   "USANT-ANTC"
		},
		{
			"origin": "USSFO-EMBR"
			"dest":   "USSFO-SFO"
		},
		{
			"origin": "USSFO-EMBR"
			"dest":   "USRIC-RICH"
		},
		{
			"origin": "USSFO-EMBR"
			"dest":   "USSFO-WPRT"
		},
		{
			"origin": "USSFO-DALY"
			"dest":   "USSFO-EMBR"
		},
		{
			"origin": "USSFO-DALY"
			"dest":   "USSFO-MLBR"
		},
		{
			"origin": "USSFO-DALY"
			"dest":   "USSFO-SFO"
		},
		{
			"origin": "USSFO-DALY"
			"dest":   "USOAK-12TH"
		},
		{
			"origin": "USSFO-DALY"
			"dest":   "USSJC-BERY"
		},
		{
			"origin": "USSFO-SFO"
			"dest":   "USSFO-EMBR"
		},
		{
			"origin": "USSFO-SFO"
			"dest":   "USSFO-MLBR"
		},
		{
			"origin": "USSFO-SFO"
			"dest":   "USSFO-DALY"
		},
		{
			"origin": "USSFO-SFO"
			"dest":   "USOAK-12TH"
		},
		{
			"origin": "USSFO-SFO"
			"dest":   "USANT-ANTC"
		},
		{
			"origin": "USOAK-12TH"
			"dest":   "USSFO-EMBR"
		},
		{
			"origin": "USOAK-12TH"
			"dest":   "USRIC-RICH"
		},
		{
			"origin": "USOAK-12TH"
			"dest":   "USSJC-BERY"
		},
		{
			"origin": "USOAK-12TH"
			"dest":   "USANT-ANTC"
		},
		{
			"origin": "USOAK-12TH"
			"dest":   "USSFO-DALY"
		},
		{
			"origin": "USRIC-RICH"
			"dest":   "USSFO-EMBR"
		},
		{
			"origin": "USRIC-RICH"
			"dest":   "USSJC-BERY"
		},
		{
			"origin": "USRIC-RICH"
			"dest":   "USOAK-12TH"
		},
		{
			"origin": "USSJC-BERY"
			"dest":   "USSFO-EMBR"
		},
		{
			"origin": "USSJC-BERY"
			"dest":   "USRIC-RICH"
		},
		{
			"origin": "USSJC-BERY"
			"dest":   "USOAK-12TH"
		},
		{
			"origin": "USSJC-BERY"
			"dest":   "USSJC-DIR"
		},
		{
			"origin": "USANT-ANTC"
			"dest":   "USSFO-EMBR"
		},
		{
			"origin": "USANT-ANTC"
			"dest":   "USOAK-12TH"
		},
		{
			"origin": "USANT-ANTC"
			"dest":   "USSFO-SFO"
		},
		{
			"origin": "USSFO-4THK"
			"dest":   "USSFO-MLBR"
		},
		{
			"origin": "USSFO-4THK"
			"dest":   "USSFO-SBRN"
		},
		{
			"origin": "USSFO-4THK"
			"dest":   "USSJC-PAO"
		},
		{
			"origin": "USSFO-4THK"
			"dest":   "USSJC-SNV"
		},
		{
			"origin": "USSFO-4THK"
			"dest":   "USSJC-DIR"
		},
		{
			"origin": "USSFO-4THK"
			"dest":   "USSFO-EMBR"
		},
		{
			"origin": "USSFO-SBRN"
			"dest":   "USSFO-4THK"
		},
		{
			"origin": "USSFO-SBRN"
			"dest":   "USSFO-EMBR"
		},
		{
			"origin": "USSFO-SBRN"
			"dest":   "USSFO-MLBR"
		},
		{
			"origin": "USSFO-SBRN"
			"dest":   "USSJC-SNV"
		},
		{
			"origin": "USSFO-BWAY"
			"dest":   "USSFO-MLBR"
		},
		{
			"origin": "USSFO-BWAY"
			"dest":   "USSFO-4THK"
		},
		{
			"origin": "USSFO-BWAY"
			"dest":   "USSJC-PAO"
		},
		{
			"origin": "USSJC-PAO"
			"dest":   "USSFO-4THK"
		},
		{
			"origin": "USSJC-PAO"
			"dest":   "USSFO-MLBR"
		},
		{
			"origin": "USSJC-PAO"
			"dest":   "USSJC-SNV"
		},
		{
			"origin": "USSJC-PAO"
			"dest":   "USSJC-DIR"
		},
		{
			"origin": "USSJC-SNV"
			"dest":   "USSFO-4THK"
		},
		{
			"origin": "USSJC-SNV"
			"dest":   "USSFO-MLBR"
		},
		{
			"origin": "USSJC-SNV"
			"dest":   "USSJC-RDW"
		},
		{
			"origin": "USSJC-SNV"
			"dest":   "USSFO-SMT"
		},
		{
			"origin": "USSJC-SNV"
			"dest":   "USSFO-HIL"
		},
		{
			"origin": "USSJC-SNV"
			"dest":   "USSJC-PAO"
		},
		{
			"origin": "USSJC-SNV"
			"dest":   "USSJC-MTV"
		},
		{
			"origin": "USSJC-SNV"
			"dest":   "USSJC-DIR"
		},
		{
			"origin": "USSJC-SNV"
			"dest":   "USSJC-SCC"
		},
		{
			"origin": "USSJC-SNV"
			"dest":   "USSJC-TAM"
		},
		{
			"origin": "USSJC-DIR"
			"dest":   "USSJC-BERY"
		},
		{
			"origin": "USSJC-DIR"
			"dest":   "USSJC-WINC"
		},
		{
			"origin": "USSJC-DIR"
			"dest":   "USSJC-OLDI"
		},
		{
			"origin": "USSJC-DIR"
			"dest":   "USSFO-4THK"
		},
		{
			"origin": "USSJC-DIR"
			"dest":   "USSFO-MLBR"
		},
		{
			"origin": "USSJC-DIR"
			"dest":   "USSJC-PAO"
		},
		{
			"origin": "USSJC-DIR"
			"dest":   "USSJC-GLR"
		},
		{
			"origin": "USSJC-GLR"
			"dest":   "USSJC-DIR"
		},
		{
			"origin": "USSFO-WPRT"
			"dest":   "USSFO-EMBR"
		},
		{
			"origin": "USSFO-WPRT"
			"dest":   "USSFO-MONT"
		},
		{
			"origin": "USSFO-WPRT"
			"dest":   "USSFO-POWL"
		},
		{
			"origin": "USSFO-LRK"
			"dest":   "USSFO-SRF"
		},
		{
			"origin": "USSFO-LRK"
			"dest":   "USSFO-SRS"
		},
		{
			"origin": "USSFO-LRK"
			"dest":   "USSFO-STS"
		},
		{
			"origin": "USSFO-FBRY"
			"dest":   "USOAK-JLS"
		},
		{
			"origin": "USSFO-FBRY"
			"dest":   "USVJO-FBR"
		},
		{
			"origin": "USSFO-FBRY"
			"dest":   "USLRK-LFT"
		},
		{
			"origin": "USOAK-12TH"
			"dest":   "USSNL-SANL"
		},
		{
			"origin": "USSCK-ACE"
			"dest":   "USSJC-DIR"
		},
		{
			"origin": "USPLS-ACE"
			"dest":   "USSJC-DIR"
		},
		{
			"origin": "USSFO-VAN"
			"dest":   "USSFO-24TH"
		},
	]
}
