package regions

regions: "nyc": {
	"region": "nyc"
	"crosswalks": [
		{
			"code":      "USNYC-NYP"
			"name":      "NY Moynihan Train Hall"
			"shortName": "NY PENN"
			"city":      "New York, NY"
			"subtitle":  "Amtrak, LIRR, NJ Transit & Subway"
			"aliases": [
				"ny-moynihan",
				"ny-penn",
				"ny-penn-station",
				"new-york-penn",
				"nyp",
			]
			"isFeatured": true
			"feedStops": {
				"amtrak":   "NYP"
				"lirr":     "237"
				"njt-rail": "105"
				"mta-subway": [
					"128",
					"A28",
				]
			}
		},
		{
			"code":      "USNYC-GCT"
			"name":      "Grand Central Terminal"
			"shortName": "GRAND CENTRAL"
			"city":      "New York, NY"
			"subtitle":  "Metro-North, LIRR & Subway"
			"aliases": [
				"grand-central",
				"gct",
				"631",
			]
			"isFeatured": true
			"feedStops": {
				"mnr":        "1"
				"lirr":       "349"
				"mta-subway": "631"
			}
		},
		{
			"code":      "USNYC-TSQ"
			"name":      "Times Sq–42 St"
			"shortName": "TIMES SQ"
			"city":      "New York, NY"
			"subtitle":  "MTA Subway Hub"
			"aliases": [
				"times-sq-42-st",
				"times-square",
				"times-sq",
				"times_sq",
				"127",
			]
			"isFeatured": true
			"feedStops": {
				"mta-subway": "127"
			}
		},
		{
			"code":      "USNYC-USQ"
			"name":      "14 St–Union Sq"
			"shortName": "UNION SQ"
			"city":      "New York, NY"
			"subtitle":  "MTA Subway Hub"
			"aliases": [
				"14-st-union-sq",
				"union-square",
				"635",
			]
			"isFeatured": true
			"feedStops": {
				"mta-subway": "635"
			}
		},
		{
			"code":      "USNYC-WTC"
			"name":      "World Trade Center"
			"shortName": "WTC"
			"city":      "New York, NY"
			"subtitle":  "PATH & MTA Subway Complex"
			"aliases": [
				"world-trade-center",
				"wtc",
				"26734",
			]
			"isFeatured": true
			"feedStops": {
				"path":       "26734"
				"mta-subway": "228"
			}
		},
		{
			"code":      "USNYC-ATL"
			"name":      "Atlantic Terminal / Barclays Ctr"
			"shortName": "ATLANTIC AV"
			"city":      "New York, NY"
			"subtitle":  "Brooklyn · LIRR & MTA Subway Hub"
			"aliases": [
				"atlantic-barclays"
			]
			"isFeatured": true
			"feedStops": {
				"lirr":       "241"
				"mta-subway": "235"
			}
		},
		{
			"code":      "USNYC-JAM"
			"name":      "Jamaica"
			"shortName": "JAMAICA"
			"city":      "New York, NY"
			"subtitle":  "Queens · LIRR Hub & Subway E/J/Z"
			"aliases": [
				"jamaica"
			]
			"isFeatured": true
			"feedStops": {
				"lirr":       "102"
				"mta-subway": "G06"
			}
		},
		{
			"code":      "USHOB-HOB"
			"name":      "Hoboken Terminal"
			"shortName": "HOBOKEN"
			"city":      "Hoboken, NJ"
			"subtitle":  "NJ Transit Rail, PATH & NY Waterway"
			"aliases": [
				"hoboken",
			]
			"isFeatured": true
			"feedStops": {
				"njt-rail":    "63"
				"path":        "26730"
				"ny-waterway": "10"
			}
		},
		{
			"code":      "USNWK-NWK"
			"name":      "Newark Penn Station"
			"shortName": "NEWARK PENN"
			"city":      "Newark, NJ"
			"subtitle":  "Amtrak, NJ Transit & PATH"
			"aliases": [
				"newark",
			]
			"isFeatured": true
			"feedStops": {
				"amtrak":   "NWK"
				"njt-rail": "107"
				"path":     "26733"
			}
		},
		{
			"code":     "USNYC-H125"
			"name":     "Harlem–125 St"
			"city":     "New York, NY"
			"subtitle": "Metro-North & Lexington Ave Subway"
			"aliases": [
				"harlem-125th",
			]
			"feedStops": {
				"mnr":        "4"
				"mta-subway": "621"
			}
		},
		{
			"code":     "USNYC-WDS"
			"name":     "Woodside / 61 St"
			"city":     "New York, NY"
			"subtitle": "Queens · LIRR & Subway 7"
			"aliases": [
				"woodside",
			]
			"feedStops": {
				"lirr":       "214"
				"mta-subway": "712"
			}
		},
		{
			"code":     "USNWK-EWR"
			"name":     "Newark Liberty International Airport"
			"city":     "Newark, NJ"
			"subtitle": "Amtrak & NJ Transit Rail"
			"aliases": [
				"newark-liberty-international-airport",
			]
			"feedStops": {
				"amtrak":   "EWR"
				"njt-rail": "37953"
			}
		},
		{
			"code":     "USNHV-NHV"
			"name":     "New Haven Union Station"
			"city":     "New Haven, CT"
			"subtitle": "Amtrak NEC, Metro-North & CTrail Hartford Line"
			"aliases": [
				"new-haven",
			]
			"feedStops": {
				"amtrak":          "NHV"
				"mnr":             "149"
				"ctrail-hartford": "65"
			}
		},
		{
			"code":     "USSTM-STM"
			"name":     "Stamford"
			"city":     "Stamford, CT"
			"subtitle": "Amtrak NEC & Metro-North"
			"aliases": [
				"stamford"
			]
			"feedStops": {
				"amtrak": "STM"
				"mnr":    "124"
			}
		},
		{
			"code":     "USTRE-TRE"
			"name":     "Trenton Transit Center"
			"city":     "Trenton, NJ"
			"subtitle": "Amtrak NEC, NJ Transit & SEPTA Regional Rail"
			"aliases": [
				"trenton",
			]
			"feedStops": {
				"amtrak":     "TRE"
				"njt-rail":   "148"
				"septa-rail": "90701"
			}
		},
		{
			"code":      "USNYC-SFER"
			"name":      "South Ferry / Whitehall Terminal"
			"shortName": "WHITEHALL"
			"city":      "New York, NY"
			"subtitle":  "Staten Island Ferry & MTA Subway 1/R/W"
			"aliases": [
				"south-ferry",
				"whitehall-ferry",
			]
			"isFeatured": true
			"feedStops": {
				"si-ferry": "whitehall"
				"mta-subway": [
					"142",
					"R27",
				]
			}
		},
		{
			"code":      "USNYC-STG"
			"name":      "St. George Terminal"
			"shortName": "ST. GEORGE"
			"city":      "Staten Island, NY"
			"subtitle":  "Staten Island Ferry, NYC Ferry & SIR"
			"aliases": [
				"st-george",
			]
			"isFeatured": true
			"feedStops": {
				"si-ferry":   "stgeorge"
				"nyc-ferry":  "137"
				"mta-subway": "S31"
			}
		},
		{
			"code":      "USNYC-P11"
			"name":      "Pier 11 / Wall St Ferry"
			"shortName": "PIER 11"
			"city":      "New York, NY"
			"subtitle":  "NYC Ferry & NY Waterway"
			"aliases": [
				"pier-11",
				"wall-st-pier-11",
			]
			"isFeatured": true
			"feedStops": {
				"nyc-ferry":   "87"
				"ny-waterway": "18"
			}
		},
		{
			"code":     "USNYC-P79"
			"name":     "Midtown W 39th St / Pier 79"
			"city":     "New York, NY"
			"subtitle": "NY Waterway & NYC Ferry"
			"aliases": [
				"midtown-w39",
				"pier-79",
			]
			"feedStops": {
				"ny-waterway": "14"
				"nyc-ferry":   "138"
			}
		},
		{
			"code":     "USNYC-BFP"
			"name":     "Brookfield Place / Battery Park City Ferry"
			"city":     "New York, NY"
			"subtitle": "NY Waterway & NYC Ferry"
			"aliases": [
				"brookfield-place-ferry",
			]
			"feedStops": {
				"ny-waterway": "4"
				"nyc-ferry":   "136"
			}
		},
		{
			"code":     "USNYC-RST"
			"name":     "Roosevelt Island"
			"city":     "New York, NY"
			"subtitle": "Roosevelt Island Tram, NYC Ferry & Subway F"
			"aliases": [
				"roosevelt-island",
			]
			"feedStops": {
				"rioc-tram":  "2437315"
				"nyc-ferry":  "25"
				"mta-subway": "B06"
			}
		},
		{
			"code":     "USNYC-MRT"
			"name":     "Manhattan Tram (E 59th St & 2nd Ave)"
			"city":     "New York, NY"
			"subtitle": "Roosevelt Island Aerial Tramway"
			"aliases": [
				"manhattan-tram",
			]
			"feedStops": {
				"rioc-tram": "2436149"
			}
		},
		{
			"code":     "USNYC-E34"
			"name":     "East 34th St Ferry Landing"
			"city":     "New York, NY"
			"subtitle": "NYC Ferry"
			"aliases": [
				"east-34th-ferry",
			]
			"feedStops": {
				"nyc-ferry": "17"
			}
		},
		{
			"code":     "USNYC-DMB"
			"name":     "DUMBO / Fulton Ferry"
			"city":     "New York, NY"
			"subtitle": "NYC Ferry"
			"aliases": [
				"dumbo-ferry",
			]
			"feedStops": {
				"nyc-ferry": "20"
			}
		},
		{
			"code":      "USHFD-HFD"
			"name":      "Hartford Union Station"
			"shortName": "HARTFORD"
			"city":      "Hartford, CT"
			"subtitle":  "CTrail Hartford Line & Amtrak"
			"aliases": [
				"hartford",
			]
			"isFeatured": true
			"feedStops": {
				"ctrail-hartford": "62"
				"amtrak":          "HFD"
			}
		},
		{
			"code":     "USSPF-SPG"
			"name":     "Springfield Union Station"
			"city":     "Springfield, MA"
			"subtitle": "CTrail Hartford Line & Amtrak"
			"aliases": [
				"springfield-ma",
			]
			"feedStops": {
				"ctrail-hartford": "68"
				"amtrak":          "SPG"
			}
		},
	]
	"featuredTrips": [
		{
			"origin": "USNYC-TSQ"
			"dest":   "USNYC-USQ"
			"comparisons": [
				[
					"USNYC-GCT",
					"USNYC-TSQ",
				],
				[
					"USNYC-WTC",
					"USNWK-NWK",
				],
				[
					"USSFO-EMBR",
					"USSFO-DALY",
				],
			]
		},
		{
			"origin": "USNYC-GCT"
			"dest":   "USSTM-STM"
			"comparisons": [
				[
					"USNYC-NYP",
					"USNWK-NWK",
				],
				[
					"USNYC-NYP",
					"USNYC-JAM",
				],
				[
					"USCHI-CUS",
					"USCHI-NPV",
				],
			]
		},
		{
			"origin": "USNYC-NYP"
			"dest":   "USNYC-JAM"
		},
		{
			"origin": "USNYC-NYP"
			"dest":   "USNYC-WDS"
		},
		{
			"origin": "USNYC-NYP"
			"dest":   "USNWK-NWK"
		},
		{
			"origin": "USNYC-NYP"
			"dest":   "USTRE-TRE"
		},
		{
			"origin": "USNYC-NYP"
			"dest":   "USNYC-TSQ"
		},
		{
			"origin": "USNYC-GCT"
			"dest":   "USNHV-NHV"
		},
		{
			"origin": "USNYC-GCT"
			"dest":   "USNYC-H125"
		},
		{
			"origin": "USNYC-GCT"
			"dest":   "USNYC-JAM"
		},
		{
			"origin": "USNYC-GCT"
			"dest":   "USNYC-TSQ"
		},
		{
			"origin": "USNYC-GCT"
			"dest":   "USNYC-USQ"
		},
		{
			"origin": "USNYC-TSQ"
			"dest":   "USNYC-GCT"
		},
		{
			"origin": "USNYC-TSQ"
			"dest":   "USNYC-WTC"
		},
		{
			"origin": "USNYC-TSQ"
			"dest":   "USNYC-ATL"
		},
		{
			"origin": "USNYC-USQ"
			"dest":   "USNYC-TSQ"
		},
		{
			"origin": "USNYC-USQ"
			"dest":   "USNYC-GCT"
		},
		{
			"origin": "USNYC-USQ"
			"dest":   "USNYC-ATL"
		},
		{
			"origin": "USNYC-WTC"
			"dest":   "USNWK-NWK"
		},
		{
			"origin": "USNYC-WTC"
			"dest":   "USHOB-HOB"
		},
		{
			"origin": "USNYC-WTC"
			"dest":   "USNYC-TSQ"
		},
		{
			"origin": "USNYC-ATL"
			"dest":   "USNYC-JAM"
		},
		{
			"origin": "USNYC-ATL"
			"dest":   "USNYC-USQ"
		},
		{
			"origin": "USNYC-JAM"
			"dest":   "USNYC-NYP"
		},
		{
			"origin": "USNYC-JAM"
			"dest":   "USNYC-GCT"
		},
		{
			"origin": "USNYC-JAM"
			"dest":   "USNYC-ATL"
		},
		{
			"origin": "USHOB-HOB"
			"dest":   "USNYC-WTC"
		},
		{
			"origin": "USNWK-NWK"
			"dest":   "USNYC-NYP"
		},
		{
			"origin": "USNWK-NWK"
			"dest":   "USNYC-WTC"
		},
		{
			"origin": "USNYC-SFER"
			"dest":   "USNYC-STG"
		},
		{
			"origin": "USNYC-P11"
			"dest":   "USNYC-E34"
		},
		{
			"origin": "USNYC-P11"
			"dest":   "USNYC-DMB"
		},
		{
			"origin": "USHOB-HOB"
			"dest":   "USNYC-BFP"
		},
		{
			"origin": "USNYC-MRT"
			"dest":   "USNYC-RST"
		},
		{
			"origin": "USNHV-NHV"
			"dest":   "USHFD-HFD"
		},
	]
}
