package regions

regions: "bay-area": {
	crosswalks: [
		{
			code:       "USSFO-MLBR"
			name:       "Millbrae"
			shortName:  "MILLBRAE"
			city:       "Millbrae, CA"
			subtitle:   "BART & Caltrain Intermodal Hub"
			aliases:    ["millbrae", "mlbr", "place_mlbr"]
			isFeatured: true
			feedStops: {
				bart:     "MLBR"
				caltrain: "place_MLBR"
			}
		},
		{
			code:       "USSFO-EMBR"
			name:       "SF Embarcadero"
			shortName:  "EMBARCADERO"
			city:       "San Francisco, CA"
			subtitle:   "BART & Muni Metro Trunk"
			aliases:    ["sf-embarcadero", "embr"]
			isFeatured: true
			feedStops: {
				bart: "EMBR"
				muni: "7217"
			}
		},
		{
			code:       "USOAK-12TH"
			name:       "12th St Oakland"
			city:       "Oakland, CA"
			subtitle:   "BART & AC Transit Tempo BRT"
			aliases:    ["12th-st-oakland", "12th"]
			isFeatured: true
			feedStops: {
				bart:             "12TH"
				"ac-transit-brt": "6175"
			}
		},
		{
			code:       "USRIC-RICH"
			name:       "Richmond"
			city:       "Richmond, CA"
			subtitle:   "BART & Amtrak Capitol Corridor / San Joaquins"
			aliases:    ["richmond", "rich"]
			isFeatured: true
			feedStops: {
				bart:   "RICH"
				amtrak: "RIC"
			}
		},
		{
			code:       "USSJC-BERY"
			name:       "Berryessa / North San Jose"
			city:       "San Jose, CA"
			subtitle:   "BART & VTA Light Rail"
			aliases:    ["berryessa", "bery", "ps_berr", "ps_brrs"]
			isFeatured: true
			feedStops: {
				bart: "BERY"
				vta:  "PS_BRRS"
			}
		},
		{
			code:       "USSFO-4THK"
			name:       "San Francisco 4th & King"
			shortName:  "SAN FRANCISCO"
			city:       "San Francisco, CA"
			subtitle:   "Caltrain Terminus & Muni N/T"
			aliases:    ["san-francisco-4th-king", "san_francisco", "sf", "4thk"]
			isFeatured: true
			feedStops: {
				caltrain: "san_francisco"
				muni:     ["7166", "5239"]
			}
		},
		{
			code:       "USSFO-SBRN"
			name:       "San Bruno"
			city:       "San Bruno, CA"
			subtitle:   "BART & Caltrain"
			aliases:    ["san-bruno", "sbrn", "san_bruno"]
			isFeatured: true
			feedStops: {
				bart:     "SBRN"
				caltrain: "san_bruno"
			}
		},
		{
			code:       "USSJC-DIR"
			name:       "San Jose Diridon"
			shortName:  "SAN JOSE DIRIDON"
			city:       "San Jose, CA"
			subtitle:   "Caltrain, VTA, ACE Rail & Amtrak Hub"
			aliases:    ["san-jose-diridon", "sj_diridon", "ps_drdn", "ps_dird", "sjc"]
			isFeatured: true
			feedStops: {
				caltrain:   "sj_diridon"
				vta:        "PS_DIRD"
				"ace-rail": "73752"
				amtrak:     "SJC"
			}
		},
		{
			code:     "USSJC-SCC"
			name:     "Santa Clara"
			city:     "Santa Clara, CA"
			subtitle: "Caltrain, ACE Rail & Amtrak Capitol Corridor"
			aliases:  ["santa-clara"]
			feedStops: {
				caltrain:   "santa_clara"
				"ace-rail": "73722"
				amtrak:     "SCC"
			}
		},
		{
			code:     "USSJC-MTV"
			name:     "Mountain View"
			city:     "Mountain View, CA"
			subtitle: "Caltrain & VTA Orange Line"
			aliases:  ["mountain-view"]
			feedStops: {
				caltrain: "mountain_view"
				vta:      "PS_MVTC"
			}
		},
		{
			code:     "USSJC-TAM"
			name:     "Tamien"
			city:     "San Jose, CA"
			subtitle: "Caltrain & VTA Blue Line"
			aliases:  ["tamien"]
			feedStops: {
				caltrain: "tamien"
				vta:      "PS_TAMN"
			}
		},
		{
			code:     "USSJC-MLP"
			name:     "Milpitas"
			city:     "Milpitas, CA"
			subtitle: "BART & VTA Orange Line"
			aliases:  ["milpitas"]
			feedStops: {
				bart: "MLPT"
				vta:  "PS_MILP"
			}
		},
		{
			code:     "USOAK-COLS"
			name:     "Oakland Coliseum"
			city:     "Oakland, CA"
			subtitle: "BART & Amtrak Capitol Corridor"
			aliases:  ["oakland-coliseum"]
			feedStops: {
				bart:   "COLS"
				amtrak: "OAC"
			}
		},
		{
			code:     "USSFO-MONT"
			name:     "Montgomery Street"
			city:     "San Francisco, CA"
			subtitle: "BART & Muni Metro"
			aliases:  ["montgomery-st"]
			feedStops: {
				bart: "MONT"
				muni: "5731"
			}
		},
		{
			code:     "USSFO-POWL"
			name:     "Powell Street"
			city:     "San Francisco, CA"
			subtitle: "BART & Muni Metro"
			aliases:  ["powell-street"]
			feedStops: {
				bart: "POWL"
				muni: "5417"
			}
		},
		{
			code:     "USSFO-CIVC"
			name:     "Civic Center / UN Plaza"
			city:     "San Francisco, CA"
			subtitle: "BART & Muni Metro"
			aliases:  ["civic-center-un-plaza"]
			feedStops: {
				bart: "CIVC"
				muni: "5727"
			}
		},
		{
			code:     "USSFO-BALB"
			name:     "Balboa Park"
			city:     "San Francisco, CA"
			subtitle: "BART & Muni Metro"
			aliases:  ["balboa-park"]
			feedStops: {
				bart: "BALB"
				muni: "5418"
			}
		},
		{
			code:       "USSFO-FBRY"
			name:       "San Francisco Ferry Building"
			shortName:  "FERRY BLDG"
			city:       "San Francisco, CA"
			subtitle:   "SF Bay Ferry & Golden Gate Ferry"
			aliases:    ["sf-ferry-building", "ferry-building"]
			isFeatured: true
			feedStops: {
				"sf-bay-ferry": "7201"
				"gg-ferry":     "SFFT"
			}
		},
		{
			code:     "USSNL-SANL"
			name:     "San Leandro"
			city:     "San Leandro, CA"
			subtitle: "BART & AC Transit Tempo BRT"
			aliases:  ["san-leandro"]
			feedStops: {
				bart:             "SANL"
				"ac-transit-brt": "6164"
			}
		},
		{
			code:     "USOAK-19TH"
			name:     "19th St Oakland / Uptown"
			city:     "Oakland, CA"
			subtitle: "BART & AC Transit Tempo BRT"
			aliases:  ["19th-st-oakland"]
			feedStops: {
				bart:             "19TH"
				"ac-transit-brt": "2488"
			}
		},
		{
			code:     "USSFO-16TH"
			name:     "16th St / Mission"
			city:     "San Francisco, CA"
			subtitle: "BART & Muni 49 Van Ness BRT"
			aliases:  ["16th-st-mission"]
			feedStops: {
				bart: "16TH"
				muni: "5551"
			}
		},
		{
			code:     "USSFO-24TH"
			name:     "24th St / Mission"
			city:     "San Francisco, CA"
			subtitle: "BART & Muni 49 Van Ness BRT"
			aliases:  ["24th-st-mission"]
			feedStops: {
				bart: "24TH"
				muni: "5565"
			}
		},
		{
			code:     "USFMT-ACMT"
			name:     "Fremont (Centerville)"
			city:     "Fremont, CA"
			subtitle: "ACE Rail & Amtrak Capitol Corridor"
			aliases:  ["fremont-ace"]
			feedStops: {
				"ace-rail": "73368"
				amtrak:     "FMT"
			}
		},
		{
			code:     "USSCL-GAC"
			name:     "Santa Clara – Great America"
			city:     "Santa Clara, CA"
			subtitle: "ACE Rail & Amtrak Capitol Corridor"
			aliases:  ["great-america-ace"]
			feedStops: {
				"ace-rail": "73422"
				amtrak:     "GAC"
			}
		},
	]
	stationOverrides: {
		"ace-rail": {
			"73757": {
				name:     "Pleasanton ACE"
				subtitle: "ACE Rail"
			}
			"73758": {
				name:     "Stockton Cabral Station"
				subtitle: "ACE Rail Eastern Terminus"
			}
		}
		bart: {
			ANTC: {
				name:       "Antioch"
				isFeatured: true
			}
			DALY: {
				name:       "Daly City"
				isFeatured: true
			}
			SFIA: {
				name:       "SFO Airport"
				subtitle:   "San Francisco International Airport"
				isFeatured: true
			}
		}
		caltrain: {
			broadway: {
				name:       "Broadway*"
				subtitle:   "Weekend-Only Caltrain Stop"
				isFeatured: true
			}
			gilroy: {
				name:       "Gilroy"
				subtitle:   "Caltrain South County"
				isFeatured: true
			}
			hillsdale: {
				name:     "Hillsdale"
				subtitle: "Caltrain"
			}
			palo_alto: {
				name:       "Palo Alto"
				isFeatured: true
			}
			redwood_city: {
				name:     "Redwood City"
				subtitle: "Caltrain"
			}
			san_mateo: {
				name:     "San Mateo"
				subtitle: "Caltrain"
			}
			sunnyvale: {
				name:       "Sunnyvale"
				subtitle:   "Caltrain & VTA Transit Center"
				isFeatured: true
			}
		}
		"gg-ferry": {
			LFT: {
				name:     "Larkspur Ferry Terminal"
				subtitle: "Golden Gate Ferry"
			}
		}
		muni: {
			"5419": {
				name:     "Van Ness"
				subtitle: "Muni Metro & 49 Van Ness BRT"
			}
			"6739": {
				name:       "West Portal"
				shortName:  "WEST PORTAL"
				subtitle:   "Muni Metro Twin Peaks Hub"
				isFeatured: true
			}
		}
		"sf-bay-ferry": {
			"7209": {
				name:       "Oakland Jack London Square Ferry"
				shortName:  "JACK LONDON"
				subtitle:   "SF Bay Ferry"
				isFeatured: true
			}
			"7212": {
				name:     "Vallejo Ferry Terminal"
				subtitle: "SF Bay Ferry"
			}
		}
		smart: {
			"3478094": {
				name:     "SMART Sonoma County Airport"
				subtitle: "SMART Train"
			}
			"3478099": {
				name:     "SMART Santa Rosa Downtown"
				subtitle: "SMART Train"
			}
			"3478107": {
				name:     "SMART San Rafael"
				subtitle: "SMART Train"
			}
			"3478108": {
				name:       "SMART Larkspur"
				shortName:  "LARKSPUR"
				subtitle:   "SMART Sonoma–Marin Terminus"
				isFeatured: true
			}
		}
		vta: {
			PS_OLDI: {
				name:     "Old Ironsides"
				subtitle: "VTA Orange & Green Line"
			}
			PS_WINC: {
				name:     "Winchester"
				subtitle: "VTA Green Line"
			}
		}
	}
	featuredTrips: [
		{
			origin: "USSFO-EMBR"
			dest:   {feed: "bart", stop: "DALY"}
			comparisons: [
				["USSFO-MLBR", "USSFO-EMBR"],
				[
					"USSFO-MLBR",
					{feed: "caltrain", stop: "palo_alto"},
				],
				[
					"USSFO-MLBR",
					{feed: "caltrain", stop: "broadway"},
				],
			]
		},
		{
			origin: "USSFO-MLBR"
			dest:   {feed: "caltrain", stop: "palo_alto"}
			comparisons: [
				["USSFO-MLBR", "USSFO-EMBR"],
				[
					"USSFO-EMBR",
					{feed: "bart", stop: "DALY"},
				],
				[
					"USSFO-MLBR",
					{feed: "caltrain", stop: "broadway"},
				],
			]
		},
		{origin: "USSFO-MLBR", dest: "USSFO-EMBR"},
		{origin: "USSFO-MLBR", dest: "USSFO-4THK"},
		{origin: "USSFO-MLBR", dest: {feed: "bart", stop: "SFIA"}},
		{origin: "USSFO-MLBR", dest: {feed: "caltrain", stop: "broadway"}},
		{origin: "USSFO-MLBR", dest: {feed: "bart", stop: "DALY"}},
		{origin: "USSFO-MLBR", dest: "USSJC-DIR"},
		{origin: "USSFO-MLBR", dest: "USOAK-12TH"},
		{origin: "USSFO-EMBR", dest: "USOAK-12TH"},
		{origin: "USSFO-EMBR", dest: "USSFO-MLBR"},
		{origin: "USSFO-EMBR", dest: "USSJC-BERY"},
		{origin: "USSFO-EMBR", dest: {feed: "bart", stop: "ANTC"}},
		{origin: "USSFO-EMBR", dest: {feed: "bart", stop: "SFIA"}},
		{origin: "USSFO-EMBR", dest: "USRIC-RICH"},
		{origin: "USSFO-EMBR", dest: {feed: "muni", stop: "6739"}},
		{origin: {feed: "bart", stop: "DALY"}, dest: "USSFO-EMBR"},
		{origin: {feed: "bart", stop: "DALY"}, dest: "USSFO-MLBR"},
		{origin: {feed: "bart", stop: "DALY"}, dest: {feed: "bart", stop: "SFIA"}},
		{origin: {feed: "bart", stop: "DALY"}, dest: "USOAK-12TH"},
		{origin: {feed: "bart", stop: "DALY"}, dest: "USSJC-BERY"},
		{origin: {feed: "bart", stop: "SFIA"}, dest: "USSFO-EMBR"},
		{origin: {feed: "bart", stop: "SFIA"}, dest: "USSFO-MLBR"},
		{origin: {feed: "bart", stop: "SFIA"}, dest: {feed: "bart", stop: "DALY"}},
		{origin: {feed: "bart", stop: "SFIA"}, dest: "USOAK-12TH"},
		{origin: {feed: "bart", stop: "SFIA"}, dest: {feed: "bart", stop: "ANTC"}},
		{origin: "USOAK-12TH", dest: "USSFO-EMBR"},
		{origin: "USOAK-12TH", dest: "USRIC-RICH"},
		{origin: "USOAK-12TH", dest: "USSJC-BERY"},
		{origin: "USOAK-12TH", dest: {feed: "bart", stop: "ANTC"}},
		{origin: "USOAK-12TH", dest: {feed: "bart", stop: "DALY"}},
		{origin: "USRIC-RICH", dest: "USSFO-EMBR"},
		{origin: "USRIC-RICH", dest: "USSJC-BERY"},
		{origin: "USRIC-RICH", dest: "USOAK-12TH"},
		{origin: "USSJC-BERY", dest: "USSFO-EMBR"},
		{origin: "USSJC-BERY", dest: "USRIC-RICH"},
		{origin: "USSJC-BERY", dest: "USOAK-12TH"},
		{origin: "USSJC-BERY", dest: "USSJC-DIR"},
		{origin: {feed: "bart", stop: "ANTC"}, dest: "USSFO-EMBR"},
		{origin: {feed: "bart", stop: "ANTC"}, dest: "USOAK-12TH"},
		{origin: {feed: "bart", stop: "ANTC"}, dest: {feed: "bart", stop: "SFIA"}},
		{origin: "USSFO-4THK", dest: "USSFO-MLBR"},
		{origin: "USSFO-4THK", dest: "USSFO-SBRN"},
		{origin: "USSFO-4THK", dest: {feed: "caltrain", stop: "palo_alto"}},
		{origin: "USSFO-4THK", dest: {feed: "caltrain", stop: "sunnyvale"}},
		{origin: "USSFO-4THK", dest: "USSJC-DIR"},
		{origin: "USSFO-4THK", dest: "USSFO-EMBR"},
		{origin: "USSFO-SBRN", dest: "USSFO-4THK"},
		{origin: "USSFO-SBRN", dest: "USSFO-EMBR"},
		{origin: "USSFO-SBRN", dest: "USSFO-MLBR"},
		{origin: "USSFO-SBRN", dest: {feed: "caltrain", stop: "sunnyvale"}},
		{origin: {feed: "caltrain", stop: "broadway"}, dest: "USSFO-MLBR"},
		{origin: {feed: "caltrain", stop: "broadway"}, dest: "USSFO-4THK"},
		{origin: {feed: "caltrain", stop: "broadway"}, dest: {feed: "caltrain", stop: "palo_alto"}},
		{origin: {feed: "caltrain", stop: "palo_alto"}, dest: "USSFO-4THK"},
		{origin: {feed: "caltrain", stop: "palo_alto"}, dest: "USSFO-MLBR"},
		{origin: {feed: "caltrain", stop: "palo_alto"}, dest: {feed: "caltrain", stop: "sunnyvale"}},
		{origin: {feed: "caltrain", stop: "palo_alto"}, dest: "USSJC-DIR"},
		{origin: {feed: "caltrain", stop: "sunnyvale"}, dest: "USSFO-4THK"},
		{origin: {feed: "caltrain", stop: "sunnyvale"}, dest: "USSFO-MLBR"},
		{origin: {feed: "caltrain", stop: "sunnyvale"}, dest: {feed: "caltrain", stop: "redwood_city"}},
		{origin: {feed: "caltrain", stop: "sunnyvale"}, dest: {feed: "caltrain", stop: "san_mateo"}},
		{origin: {feed: "caltrain", stop: "sunnyvale"}, dest: {feed: "caltrain", stop: "hillsdale"}},
		{origin: {feed: "caltrain", stop: "sunnyvale"}, dest: {feed: "caltrain", stop: "palo_alto"}},
		{origin: {feed: "caltrain", stop: "sunnyvale"}, dest: "USSJC-MTV"},
		{origin: {feed: "caltrain", stop: "sunnyvale"}, dest: "USSJC-DIR"},
		{origin: {feed: "caltrain", stop: "sunnyvale"}, dest: "USSJC-SCC"},
		{origin: {feed: "caltrain", stop: "sunnyvale"}, dest: "USSJC-TAM"},
		{origin: "USSJC-DIR", dest: "USSJC-BERY"},
		{origin: "USSJC-DIR", dest: {feed: "vta", stop: "PS_WINC"}},
		{origin: "USSJC-DIR", dest: {feed: "vta", stop: "PS_OLDI"}},
		{origin: "USSJC-DIR", dest: "USSFO-4THK"},
		{origin: "USSJC-DIR", dest: "USSFO-MLBR"},
		{origin: "USSJC-DIR", dest: {feed: "caltrain", stop: "palo_alto"}},
		{origin: "USSJC-DIR", dest: {feed: "caltrain", stop: "gilroy"}},
		{origin: {feed: "caltrain", stop: "gilroy"}, dest: "USSJC-DIR"},
		{origin: {feed: "muni", stop: "6739"}, dest: "USSFO-EMBR"},
		{origin: {feed: "muni", stop: "6739"}, dest: "USSFO-MONT"},
		{origin: {feed: "muni", stop: "6739"}, dest: "USSFO-POWL"},
		{origin: {feed: "smart", stop: "3478108"}, dest: {feed: "smart", stop: "3478107"}},
		{origin: {feed: "smart", stop: "3478108"}, dest: {feed: "smart", stop: "3478099"}},
		{origin: {feed: "smart", stop: "3478108"}, dest: {feed: "smart", stop: "3478094"}},
		{origin: "USSFO-FBRY", dest: {feed: "sf-bay-ferry", stop: "7209"}},
		{origin: "USSFO-FBRY", dest: {feed: "sf-bay-ferry", stop: "7212"}},
		{origin: "USSFO-FBRY", dest: {feed: "gg-ferry", stop: "LFT"}},
		{origin: "USOAK-12TH", dest: "USSNL-SANL"},
		{origin: {feed: "ace-rail", stop: "73758"}, dest: "USSJC-DIR"},
		{origin: {feed: "ace-rail", stop: "73757"}, dest: "USSJC-DIR"},
		{origin: {feed: "muni", stop: "5419"}, dest: "USSFO-24TH"},
	]
}
