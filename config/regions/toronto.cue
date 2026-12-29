package regions

regions: toronto: {
	crosswalks: [
		{
			code:       "CATOR-UN"
			name:       "Toronto Union Station"
			shortName:  "Toronto Union"
			city:       "Toronto, ON"
			subtitle:   "TTC Line 1 & 509/510 Streetcars · GO Rail · UP Express · Amtrak"
			aliases:    ["union-toronto", "union-station-toronto", "toronto", "toronto-union", "usamr-two"]
			isFeatured: true
			feedStops: {
				ttc:          "13815"
				"go-transit": "UN"
				"up-express": "UN"
				amtrak:       "TWO"
			}
		},
		{
			code:       "CATOR-DWT"
			name:       "Dundas West / Bloor"
			shortName:  "Dundas West"
			city:       "Toronto, ON"
			subtitle:   "TTC Line 2 · 504/505 Streetcars · GO Kitchener · UP Express"
			aliases:    ["dundas-west", "bloor-go", "dundas-west-bloor"]
			isFeatured: true
			feedStops: {
				ttc:          "13769"
				"go-transit": "BL"
				"up-express": "BL"
			}
		},
		{
			code:       "CATOR-KEN"
			name:       "Kennedy Station"
			shortName:  "Kennedy"
			city:       "Toronto, ON"
			subtitle:   "TTC Line 2 Bloor–Danforth · Line 5 Eglinton · GO Stouffville"
			aliases:    ["kennedy-toronto", "kennedy-go", "kennedy-ttc"]
			isFeatured: true
			feedStops: {
				ttc:          "13865"
				"go-transit": "KE"
			}
		},
		{
			code:       "CATOR-KIP"
			name:       "Kipling Station"
			shortName:  "Kipling"
			city:       "Toronto, ON"
			subtitle:   "TTC Line 2 Bloor–Danforth · GO Milton"
			aliases:    ["kipling", "kipling-go"]
			isFeatured: true
			feedStops: {
				ttc:          "13785"
				"go-transit": "KP"
			}
		},
		{
			code:       "CATOR-DVP"
			name:       "Downsview Park Station"
			shortName:  "Downsview Park"
			city:       "Toronto, ON"
			subtitle:   "TTC Line 1 University · GO Barrie"
			aliases:    ["downsview-park"]
			isFeatured: true
			feedStops: {
				ttc:          "15664"
				"go-transit": "DW"
			}
		},
		{
			code:       "CATOR-MTD"
			name:       "Mount Dennis"
			city:       "Toronto, ON"
			subtitle:   "GO Kitchener · UP Express"
			aliases:    ["mount-dennis"]
			isFeatured: false
			feedStops: {
				"go-transit": "MD"
				"up-express": "MD"
			}
		},
		{
			code:       "CAOKV-OKV"
			name:       "Oakville GO"
			city:       "Oakville, ON"
			subtitle:   "GO Lakeshore West · Amtrak Maple Leaf"
			aliases:    ["oakville", "oakville-go", "usamr-okl"]
			isFeatured: true
			feedStops: {
				"go-transit": "OA"
				amtrak:       "OKL"
			}
		},
		{
			code:       "CABUL-ALD"
			name:       "Aldershot GO"
			city:       "Burlington, ON"
			subtitle:   "GO Lakeshore West · Amtrak Maple Leaf"
			aliases:    ["aldershot", "aldershot-go", "burlington-aldershot", "usamr-ast"]
			isFeatured: false
			feedStops: {
				"go-transit": "AL"
				amtrak:       "AST"
			}
		},
		{
			code:       "CASTC-SCA"
			name:       "St. Catharines GO"
			city:       "St. Catharines, ON"
			subtitle:   "GO Lakeshore West · Amtrak Maple Leaf"
			aliases:    ["st-catharines", "usamr-sca"]
			isFeatured: false
			feedStops: {
				"go-transit": "SCTH"
				amtrak:       "SCA"
			}
		},
		{
			code:       "CANIF-NFS"
			name:       "Niagara Falls (ON)"
			shortName:  "Niagara Falls ON"
			city:       "Niagara Falls, ON"
			subtitle:   "GO Lakeshore West · Amtrak Maple Leaf"
			aliases:    ["niagara-falls-on", "niagara-falls-go", "usamr-nfs"]
			isFeatured: true
			feedStops: {
				"go-transit": "NI"
				amtrak:       "NFS"
			}
		},
	]
	stationOverrides: {
		"go-transit": {
			BR: {
				name:       "Brampton Innovation District GO"
				shortName:  "Brampton GO"
				subtitle:   "GO Kitchener"
				isFeatured: false
			}
			EX: {
				name:       "Exhibition GO"
				subtitle:   "GO Lakeshore West"
				isFeatured: false
			}
			KI: {
				name:       "Kitchener GO"
				subtitle:   "GO Kitchener Western Terminus"
				isFeatured: true
			}
			OS: {
				name:       "Durham College Oshawa GO"
				shortName:  "Oshawa GO"
				subtitle:   "GO Lakeshore East Terminus"
				isFeatured: true
			}
			WR: {
				name:       "West Harbour GO"
				subtitle:   "GO Lakeshore West · Downtown Hamilton"
				isFeatured: true
			}
		}
		ttc: {
			"13795": {
				name:       "Eglinton Station"
				shortName:  "Eglinton"
				subtitle:   "TTC Line 1 Yonge · Line 5 Eglinton"
				isFeatured: true
			}
			"13831": {
				name:       "Cedarvale Station"
				shortName:  "Cedarvale"
				subtitle:   "TTC Line 1 University · Line 5 Eglinton"
				isFeatured: true
			}
			"13851": {
				name:       "Spadina Station"
				shortName:  "Spadina"
				subtitle:   "TTC Line 1 · Line 2 · 510 Spadina Streetcar"
				isFeatured: true
			}
			"13855": {
				name:       "St George Station"
				shortName:  "St George"
				subtitle:   "TTC Line 1 Yonge–University · Line 2 Bloor–Danforth"
				isFeatured: true
			}
			"13859": {
				name:       "Sheppard-Yonge Station"
				shortName:  "Sheppard-Yonge"
				subtitle:   "TTC Line 1 Yonge · Line 4 Sheppard"
				isFeatured: true
			}
			"13863": {
				name:       "Bloor-Yonge Station"
				shortName:  "Bloor-Yonge"
				subtitle:   "TTC Line 1 Yonge–University · Line 2 Bloor–Danforth"
				isFeatured: true
			}
			"14111": {
				name:       "Finch Station"
				shortName:  "Finch"
				subtitle:   "TTC Line 1 Yonge Northern Terminus"
				isFeatured: true
			}
			"15658": {
				name:       "Finch West Station"
				shortName:  "Finch West"
				subtitle:   "TTC Line 1 University · Line 6 Finch West"
				isFeatured: true
			}
			"15662": {
				name:       "Vaughan Metropolitan Centre"
				shortName:  "Vaughan Metro"
				subtitle:   "TTC Line 1 Terminal"
				isFeatured: true
			}
		}
		"up-express": {
			PA: {
				name:       "Toronto Pearson Airport (UP Express)"
				shortName:  "Pearson YYZ"
				subtitle:   "UP Express Terminal 1"
				isFeatured: true
			}
		}
	}
	featuredTrips: [
		{origin: "CATOR-UN", dest: {feed: "up-express", stop: "PA"}},
		{origin: "CATOR-UN", dest: {feed: "ttc", stop: "14111"}},
		{origin: {feed: "ttc", stop: "13855"}, dest: "CATOR-KEN"},
		{origin: "CATOR-DWT", dest: {feed: "ttc", stop: "13859"}},
		{origin: {feed: "ttc", stop: "13831"}, dest: {feed: "ttc", stop: "13795"}},
		{origin: "CATOR-UN", dest: {feed: "ttc", stop: "15662"}},
		{origin: "CATOR-UN", dest: "CAOKV-OKV"},
		{origin: "CATOR-UN", dest: {feed: "go-transit", stop: "WR"}},
		{origin: "CATOR-UN", dest: {feed: "go-transit", stop: "OS"}},
		{origin: "CATOR-UN", dest: {feed: "go-transit", stop: "KI"}},
	]
}
