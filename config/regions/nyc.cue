package regions

regions: nyc: {
	crosswalks: [
		{
			code:       "USNYC-NYP"
			name:       "NY Moynihan Train Hall"
			shortName:  "NY PENN"
			city:       "New York, NY"
			subtitle:   "Amtrak, LIRR, NJ Transit & Subway"
			aliases:    ["ny-moynihan", "ny-penn", "ny-penn-station", "new-york-penn", "nyp"]
			isFeatured: true
			feedStops: {
				amtrak:       "NYP"
				lirr:         "237"
				"njt-rail":   "105"
				"mta-subway": ["128", "A28"]
			}
		},
		{
			code:       "USNYC-GCT"
			name:       "Grand Central Terminal"
			shortName:  "GRAND CENTRAL"
			city:       "New York, NY"
			subtitle:   "Metro-North, LIRR & Subway"
			aliases:    ["grand-central", "gct", "631"]
			isFeatured: true
			feedStops: {
				mnr:          "1"
				lirr:         "349"
				"mta-subway": "631"
			}
		},
		{
			code:       "USNYC-WTC"
			name:       "World Trade Center"
			shortName:  "WTC"
			city:       "New York, NY"
			subtitle:   "PATH & MTA Subway Complex"
			aliases:    ["world-trade-center", "wtc", "26734"]
			isFeatured: true
			feedStops: {
				path:         "26734"
				"mta-subway": "228"
			}
		},
		{
			code:       "USNYC-ATL"
			name:       "Atlantic Terminal / Barclays Ctr"
			shortName:  "ATLANTIC AV"
			city:       "New York, NY"
			subtitle:   "Brooklyn · LIRR & MTA Subway Hub"
			aliases:    ["atlantic-barclays"]
			isFeatured: true
			feedStops: {
				lirr:         "241"
				"mta-subway": "235"
			}
		},
		{
			code:       "USNYC-JAM"
			name:       "Jamaica"
			shortName:  "JAMAICA"
			city:       "New York, NY"
			subtitle:   "Queens · LIRR Hub & Subway E/J/Z"
			aliases:    ["jamaica"]
			isFeatured: true
			feedStops: {
				lirr:         "102"
				"mta-subway": "G06"
			}
		},
		{
			code:       "USHOB-HOB"
			name:       "Hoboken Terminal"
			shortName:  "HOBOKEN"
			city:       "Hoboken, NJ"
			subtitle:   "NJ Transit Rail, PATH & NY Waterway"
			aliases:    ["hoboken"]
			isFeatured: true
			feedStops: {
				"njt-rail":    "63"
				path:          "26730"
				"ny-waterway": "10"
			}
		},
		{
			code:       "USNWK-NWK"
			name:       "Newark Penn Station"
			shortName:  "NEWARK PENN"
			city:       "Newark, NJ"
			subtitle:   "Amtrak, NJ Transit & PATH"
			aliases:    ["newark"]
			isFeatured: true
			feedStops: {
				amtrak:     "NWK"
				"njt-rail": "107"
				path:       "26733"
			}
		},
		{
			code:     "USNYC-H125"
			name:     "Harlem–125 St"
			city:     "New York, NY"
			subtitle: "Metro-North & Lexington Ave Subway"
			aliases:  ["harlem-125th"]
			feedStops: {
				mnr:          "4"
				"mta-subway": "621"
			}
		},
		{
			code:     "USNYC-WDS"
			name:     "Woodside / 61 St"
			city:     "New York, NY"
			subtitle: "Queens · LIRR & Subway 7"
			aliases:  ["woodside"]
			feedStops: {
				lirr:         "214"
				"mta-subway": "712"
			}
		},
		{
			code:     "USNWK-EWR"
			name:     "Newark Liberty International Airport"
			city:     "Newark, NJ"
			subtitle: "Amtrak & NJ Transit Rail"
			aliases:  ["newark-liberty-international-airport"]
			feedStops: {
				amtrak:     "EWR"
				"njt-rail": "37953"
			}
		},
		{
			code:     "USNHV-NHV"
			name:     "New Haven Union Station"
			city:     "New Haven, CT"
			subtitle: "Amtrak NEC, Metro-North & CTrail Hartford Line"
			aliases:  ["new-haven"]
			feedStops: {
				amtrak:            "NHV"
				mnr:               "149"
				"ctrail-hartford": "65"
			}
		},
		{
			code:     "USSTM-STM"
			name:     "Stamford"
			city:     "Stamford, CT"
			subtitle: "Amtrak NEC & Metro-North"
			aliases:  ["stamford"]
			feedStops: {
				amtrak: "STM"
				mnr:    "124"
			}
		},
		{
			code:     "USTRE-TRE"
			name:     "Trenton Transit Center"
			city:     "Trenton, NJ"
			subtitle: "Amtrak NEC, NJ Transit & SEPTA Regional Rail"
			aliases:  ["trenton"]
			feedStops: {
				amtrak:       "TRE"
				"njt-rail":   "148"
				"septa-rail": "90701"
			}
		},
		{
			code:       "USNYC-SFER"
			name:       "South Ferry / Whitehall Terminal"
			shortName:  "WHITEHALL"
			city:       "New York, NY"
			subtitle:   "Staten Island Ferry & MTA Subway 1/R/W"
			aliases:    ["south-ferry", "whitehall-ferry"]
			isFeatured: true
			feedStops: {
				"si-ferry":   "whitehall"
				"mta-subway": ["142", "R27"]
			}
		},
		{
			code:       "USNYC-STG"
			name:       "St. George Terminal"
			shortName:  "ST. GEORGE"
			city:       "Staten Island, NY"
			subtitle:   "Staten Island Ferry, NYC Ferry & SIR"
			aliases:    ["st-george"]
			isFeatured: true
			feedStops: {
				"si-ferry":   "stgeorge"
				"nyc-ferry":  "137"
				"mta-subway": "S31"
			}
		},
		{
			code:       "USNYC-P11"
			name:       "Pier 11 / Wall St Ferry"
			shortName:  "PIER 11"
			city:       "New York, NY"
			subtitle:   "NYC Ferry & NY Waterway"
			aliases:    ["pier-11", "wall-st-pier-11"]
			isFeatured: true
			feedStops: {
				"nyc-ferry":   "87"
				"ny-waterway": "18"
			}
		},
		{
			code:     "USNYC-P79"
			name:     "Midtown W 39th St / Pier 79"
			city:     "New York, NY"
			subtitle: "NY Waterway & NYC Ferry"
			aliases:  ["midtown-w39", "pier-79"]
			feedStops: {
				"ny-waterway": "14"
				"nyc-ferry":   "138"
			}
		},
		{
			code:     "USNYC-BFP"
			name:     "Brookfield Place / Battery Park City Ferry"
			city:     "New York, NY"
			subtitle: "NY Waterway & NYC Ferry"
			aliases:  ["brookfield-place-ferry"]
			feedStops: {
				"ny-waterway": "4"
				"nyc-ferry":   "136"
			}
		},
		{
			code:     "USNYC-RST"
			name:     "Roosevelt Island"
			city:     "New York, NY"
			subtitle: "Roosevelt Island Tram, NYC Ferry & Subway F"
			aliases:  ["roosevelt-island"]
			feedStops: {
				"rioc-tram":  "2437315"
				"nyc-ferry":  "25"
				"mta-subway": "B06"
			}
		},
		{
			code:       "USHFD-HFD"
			name:       "Hartford Union Station"
			shortName:  "HARTFORD"
			city:       "Hartford, CT"
			subtitle:   "CTrail Hartford Line & Amtrak"
			aliases:    ["hartford"]
			isFeatured: true
			feedStops: {
				"ctrail-hartford": "62"
				amtrak:            "HFD"
			}
		},
		{
			code:     "USSPF-SPG"
			name:     "Springfield Union Station"
			city:     "Springfield, MA"
			subtitle: "CTrail Hartford Line & Amtrak"
			aliases:  ["springfield-ma"]
			feedStops: {
				"ctrail-hartford": "68"
				amtrak:            "SPG"
			}
		},
	]
	stationOverrides: {
		"mta-subway": {
			"127": {
				name:       "Times Sq–42 St"
				shortName:  "TIMES SQ"
				subtitle:   "MTA Subway Hub"
				isFeatured: true
			}
			"635": {
				name:       "14 St–Union Sq"
				shortName:  "UNION SQ"
				subtitle:   "MTA Subway Hub"
				isFeatured: true
			}
		}
		"nyc-ferry": {
			"17": {
				name:     "East 34th St Ferry Landing"
				subtitle: "NYC Ferry"
			}
			"20": {
				name:     "DUMBO / Fulton Ferry"
				subtitle: "NYC Ferry"
			}
		}
		"rioc-tram": {
			"2436149": {
				name:     "Manhattan Tram (E 59th St & 2nd Ave)"
				subtitle: "Roosevelt Island Aerial Tramway"
			}
		}
	}
	featuredTrips: [
		{
			origin: {feed: "mta-subway", stop: "127"}
			dest:   {feed: "mta-subway", stop: "635"}
			comparisons: [
				[
					"USNYC-GCT",
					{feed: "mta-subway", stop: "127"},
				],
				["USNYC-WTC", "USNWK-NWK"],
				[
					"USSFO-EMBR",
					{feed: "bart", stop: "DALY"},
				],
			]
		},
		{
			origin: "USNYC-GCT"
			dest:   "USSTM-STM"
			comparisons: [
				["USNYC-NYP", "USNWK-NWK"],
				["USNYC-NYP", "USNYC-JAM"],
				["USCHI-CUS", "USCHI-NPV"],
			]
		},
		{origin: "USNYC-NYP", dest: "USNYC-JAM"},
		{origin: "USNYC-NYP", dest: "USNYC-WDS"},
		{origin: "USNYC-NYP", dest: "USNWK-NWK"},
		{origin: "USNYC-NYP", dest: "USTRE-TRE"},
		{origin: "USNYC-NYP", dest: {feed: "mta-subway", stop: "127"}},
		{origin: "USNYC-GCT", dest: "USNHV-NHV"},
		{origin: "USNYC-GCT", dest: "USNYC-H125"},
		{origin: "USNYC-GCT", dest: "USNYC-JAM"},
		{origin: "USNYC-GCT", dest: {feed: "mta-subway", stop: "127"}},
		{origin: "USNYC-GCT", dest: {feed: "mta-subway", stop: "635"}},
		{origin: {feed: "mta-subway", stop: "127"}, dest: "USNYC-GCT"},
		{origin: {feed: "mta-subway", stop: "127"}, dest: "USNYC-WTC"},
		{origin: {feed: "mta-subway", stop: "127"}, dest: "USNYC-ATL"},
		{origin: {feed: "mta-subway", stop: "635"}, dest: {feed: "mta-subway", stop: "127"}},
		{origin: {feed: "mta-subway", stop: "635"}, dest: "USNYC-GCT"},
		{origin: {feed: "mta-subway", stop: "635"}, dest: "USNYC-ATL"},
		{origin: "USNYC-WTC", dest: "USNWK-NWK"},
		{origin: "USNYC-WTC", dest: "USHOB-HOB"},
		{origin: "USNYC-WTC", dest: {feed: "mta-subway", stop: "127"}},
		{origin: "USNYC-ATL", dest: "USNYC-JAM"},
		{origin: "USNYC-ATL", dest: {feed: "mta-subway", stop: "635"}},
		{origin: "USNYC-JAM", dest: "USNYC-NYP"},
		{origin: "USNYC-JAM", dest: "USNYC-GCT"},
		{origin: "USNYC-JAM", dest: "USNYC-ATL"},
		{origin: "USHOB-HOB", dest: "USNYC-WTC"},
		{origin: "USNWK-NWK", dest: "USNYC-NYP"},
		{origin: "USNWK-NWK", dest: "USNYC-WTC"},
		{origin: "USNYC-SFER", dest: "USNYC-STG"},
		{origin: "USNYC-P11", dest: {feed: "nyc-ferry", stop: "17"}},
		{origin: "USNYC-P11", dest: {feed: "nyc-ferry", stop: "20"}},
		{origin: "USHOB-HOB", dest: "USNYC-BFP"},
		{origin: {feed: "rioc-tram", stop: "2436149"}, dest: "USNYC-RST"},
		{origin: "USNHV-NHV", dest: "USHFD-HFD"},
	]
}
