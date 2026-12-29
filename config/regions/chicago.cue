package regions

regions: chicago: {
	crosswalks: [
		{
			code:       "USCHI-CUS"
			name:       "Chicago Union Station"
			shortName:  "CHICAGO UNION"
			city:       "Chicago, IL"
			subtitle:   "Amtrak & Metra Hub"
			aliases:    ["chicago-union", "chi", "cus"]
			isFeatured: true
			feedStops: {
				amtrak: "CHI"
				metra:  "CUS"
			}
		},
		{
			code:       "USCHI-OTC"
			name:       "Ogilvie Transportation Center"
			shortName:  "OGILVIE"
			city:       "Chicago, IL"
			subtitle:   "Metra UP Lines & CTA Clinton"
			aliases:    ["ogilvie-center", "otc"]
			isFeatured: true
			feedStops: {
				metra: "OTC"
				cta:   "41160"
			}
		},
		{
			code:       "USCHI-MIL"
			name:       "Millennium Station"
			shortName:  "MILLENNIUM"
			city:       "Chicago, IL"
			subtitle:   "Metra Electric & South Shore Line"
			aliases:    ["millennium-station"]
			isFeatured: true
			feedStops: {
				metra:         "MILLENNIUM"
				"south-shore": "s1"
			}
		},
		{
			code:       "USCHI-DVS"
			name:       "Evanston / Davis St"
			shortName:  "DAVIS ST"
			city:       "Evanston, IL"
			subtitle:   "CTA Purple, Metra UP-N & Pace Pulse Dempster"
			aliases:    ["davis-evanston"]
			isFeatured: true
			feedStops: {
				cta:          "40050"
				metra:        "EVANSTON"
				"pace-pulse": "213n0005"
			}
		},
		{
			code:       "USCHI-NPV"
			name:       "Naperville"
			shortName:  "NAPERVILLE"
			city:       "Naperville, IL"
			subtitle:   "Metra BNSF & Amtrak"
			aliases:    ["naperville"]
			isFeatured: true
			feedStops: {
				metra:  "NAPERVILLE"
				amtrak: "NPV"
			}
		},
		{
			code:     "USCHI-LSS"
			name:     "LaSalle Street / Van Buren"
			city:     "Chicago, IL"
			subtitle: "Metra Rock Island & CTA 'L'"
			aliases:  ["lasalle-chicago"]
			feedStops: {
				metra: "LSS"
				cta:   ["40160", "41340"]
			}
		},
		{
			code:     "USCHI-JOL"
			name:     "Joliet Union Station"
			city:     "Joliet, IL"
			subtitle: "Metra Heritage/Rock Island & Amtrak"
			aliases:  ["joliet"]
			feedStops: {
				amtrak: "JOL"
				metra:  "JOLIET"
			}
		},
		{
			code:       "USCHI-JFP"
			name:       "Jefferson Park Transit Center"
			shortName:  "JEFFERSON PK"
			city:       "Chicago, IL"
			subtitle:   "CTA Blue Line, Metra UP-NW & Pace Pulse Milwaukee"
			aliases:    ["jefferson-park"]
			isFeatured: true
			feedStops: {
				cta:          "41280"
				metra:        "JEFFERSONP"
				"pace-pulse": "270n0005"
			}
		},
		{
			code:     "USSKO-DSK"
			name:     "Dempster-Skokie"
			city:     "Skokie, IL"
			subtitle: "CTA Yellow Line & Pace Pulse Dempster"
			aliases:  ["dempster-skokie"]
			feedStops: {
				cta:          "40140"
				"pace-pulse": "101w0001"
			}
		},
		{
			code:     "USDPL-DPL"
			name:     "Des Plaines"
			city:     "Des Plaines, IL"
			subtitle: "Metra UP-NW & Pace Pulse Dempster"
			aliases:  ["des-plaines"]
			feedStops: {
				metra:        "DESPLAINES"
				"pace-pulse": "250e0005"
			}
		},
		{
			code:     "USCHI-VBN"
			name:     "Van Buren St."
			city:     "Chicago, IL"
			subtitle: "Metra Electric & South Shore Line"
			aliases:  ["van-buren-chicago"]
			feedStops: {
				metra:         "VANBUREN"
				"south-shore": "s2"
			}
		},
		{
			code:     "USCHI-57TH"
			name:     "55th–57th St (Hyde Park)"
			city:     "Chicago, IL"
			subtitle: "Metra Electric & South Shore Line"
			aliases:  ["hyde-park-57th"]
			feedStops: {
				metra:         "55-56-57TH"
				"south-shore": "s5"
			}
		},
	]
	stationOverrides: {
		cta: {
			"40380": {
				name:       "Clark/Lake"
				shortName:  "CLARK/LAKE"
				subtitle:   "CTA 'L' Loop Hub (6 Lines)"
				isFeatured: true
			}
			"40890": {
				name:       "O'Hare"
				shortName:  "O'HARE"
				subtitle:   "CTA Blue Line Airport Terminus"
				isFeatured: true
			}
			"40930": {
				name:     "Midway"
				subtitle: "CTA Orange Line Airport Terminus"
			}
			"41400": {
				name:       "Roosevelt"
				shortName:  "ROOSEVELT"
				subtitle:   "CTA Red, Green & Orange Lines"
				isFeatured: true
			}
		}
		metra: {
			"51ST-53RD": {
				name:     "51st/53rd St (Hyde Park)"
				subtitle: "Metra Electric"
			}
			AURORA: {
				name:     "Aurora"
				subtitle: "Metra BNSF Line"
			}
		}
		"south-shore": {
			s19: {
				name:     "South Bend Airport"
				subtitle: "South Shore Line Eastern Terminus"
			}
		}
	}
	featuredTrips: [
		{
			origin: {feed: "cta", stop: "40380"}
			dest:   {feed: "cta", stop: "40890"}
			comparisons: [
				[
					{feed: "cta", stop: "40380"},
					{feed: "cta", stop: "40930"},
				],
				[
					{feed: "mta-subway", stop: "127"},
					{feed: "mta-subway", stop: "635"},
				],
				[
					"USSFO-EMBR",
					{feed: "bart", stop: "SFIA"},
				],
			]
		},
		{
			origin: "USCHI-CUS"
			dest:   "USCHI-NPV"
			comparisons: [
				[
					"USCHI-CUS",
					{feed: "amtrak", stop: "MKE"},
				],
				[
					"USCHI-CUS",
					{feed: "amtrak", stop: "STL"},
				],
				[
					"USSFO-MLBR",
					{feed: "caltrain", stop: "palo_alto"},
				],
			]
		},
		{origin: "USCHI-CUS", dest: {feed: "metra", stop: "AURORA"}},
		{origin: "USCHI-CUS", dest: "USCHI-JOL"},
		{origin: "USCHI-CUS", dest: {feed: "amtrak", stop: "MKE"}},
		{origin: "USCHI-CUS", dest: {feed: "amtrak", stop: "STL"}},
		{origin: {feed: "cta", stop: "40380"}, dest: {feed: "cta", stop: "40930"}},
		{origin: {feed: "cta", stop: "40380"}, dest: {feed: "cta", stop: "41400"}},
		{origin: {feed: "cta", stop: "40380"}, dest: "USCHI-DVS"},
		{origin: {feed: "cta", stop: "40890"}, dest: {feed: "cta", stop: "40380"}},
		{origin: {feed: "cta", stop: "40890"}, dest: "USCHI-LSS"},
		{origin: {feed: "cta", stop: "41400"}, dest: {feed: "cta", stop: "40380"}},
		{origin: {feed: "cta", stop: "41400"}, dest: {feed: "cta", stop: "40930"}},
		{origin: "USCHI-OTC", dest: "USCHI-DVS"},
		{origin: "USCHI-OTC", dest: {feed: "cta", stop: "40380"}},
		{origin: "USCHI-MIL", dest: {feed: "metra", stop: "51ST-53RD"}},
		{origin: "USCHI-MIL", dest: "USCHI-57TH"},
		{origin: "USCHI-MIL", dest: {feed: "south-shore", stop: "s19"}},
		{origin: "USCHI-DVS", dest: {feed: "cta", stop: "40380"}},
		{origin: "USCHI-DVS", dest: "USCHI-OTC"},
		{origin: "USCHI-DVS", dest: "USSKO-DSK"},
		{origin: "USCHI-JFP", dest: "USDPL-DPL"},
		{origin: "USCHI-NPV", dest: "USCHI-CUS"},
	]
}
