package regions

regions: "toronto": {
	"region": "toronto"
	"crosswalks": [
		{
			"code":       "CATOR-UN"
			"name":       "Toronto Union Station"
			"shortName":  "Toronto Union"
			"city":       "Toronto, ON"
			"subtitle":   "TTC Line 1 & 509/510 Streetcars · GO Rail · UP Express · Amtrak"
			"aliases":    ["union-toronto", "union-station-toronto", "toronto", "toronto-union", "usamr-two"]
			"isFeatured": true
			"feedStops": {
				"ttc":        "13815"
				"go-transit": "UN"
				"up-express": "UN"
				"amtrak":     "TWO"
			}
		},
		{
			"code":       "CATOR-BYG"
			"name":       "Bloor-Yonge Station"
			"shortName":  "Bloor-Yonge"
			"city":       "Toronto, ON"
			"subtitle":   "TTC Line 1 Yonge–University · Line 2 Bloor–Danforth"
			"aliases":    ["bloor-yonge", "bloor-yonge-ttc"]
			"isFeatured": true
			"feedStops": {
				"ttc": "13863"
			}
		},
		{
			"code":       "CATOR-STG"
			"name":       "St George Station"
			"shortName":  "St George"
			"city":       "Toronto, ON"
			"subtitle":   "TTC Line 1 Yonge–University · Line 2 Bloor–Danforth"
			"aliases":    ["st-george-toronto", "st-george-ttc"]
			"isFeatured": true
			"feedStops": {
				"ttc": "13855"
			}
		},
		{
			"code":       "CATOR-SPA"
			"name":       "Spadina Station"
			"shortName":  "Spadina"
			"city":       "Toronto, ON"
			"subtitle":   "TTC Line 1 · Line 2 · 510 Spadina Streetcar"
			"aliases":    ["spadina", "spadina-ttc"]
			"isFeatured": true
			"feedStops": {
				"ttc": "13851"
			}
		},
		{
			"code":       "CATOR-DWT"
			"name":       "Dundas West / Bloor"
			"shortName":  "Dundas West"
			"city":       "Toronto, ON"
			"subtitle":   "TTC Line 2 · 504/505 Streetcars · GO Kitchener · UP Express"
			"aliases":    ["dundas-west", "bloor-go", "dundas-west-bloor"]
			"isFeatured": true
			"feedStops": {
				"ttc":        "13769"
				"go-transit": "BL"
				"up-express": "BL"
			}
		},
		{
			"code":       "CATOR-KEN"
			"name":       "Kennedy Station"
			"shortName":  "Kennedy"
			"city":       "Toronto, ON"
			"subtitle":   "TTC Line 2 Bloor–Danforth · Line 5 Eglinton · GO Stouffville"
			"aliases":    ["kennedy-toronto", "kennedy-go", "kennedy-ttc"]
			"isFeatured": true
			"feedStops": {
				"ttc":        "13865"
				"go-transit": "KE"
			}
		},
		{
			"code":       "CATOR-KIP"
			"name":       "Kipling Station"
			"shortName":  "Kipling"
			"city":       "Toronto, ON"
			"subtitle":   "TTC Line 2 Bloor–Danforth · GO Milton"
			"aliases":    ["kipling", "kipling-go"]
			"isFeatured": true
			"feedStops": {
				"ttc":        "13785"
				"go-transit": "KP"
			}
		},
		{
			"code":       "CATOR-EGL"
			"name":       "Eglinton Station"
			"shortName":  "Eglinton"
			"city":       "Toronto, ON"
			"subtitle":   "TTC Line 1 Yonge · Line 5 Eglinton"
			"aliases":    ["eglinton", "eglinton-ttc"]
			"isFeatured": true
			"feedStops": {
				"ttc": "13795"
			}
		},
		{
			"code":       "CATOR-CDN"
			"name":       "Cedarvale Station"
			"shortName":  "Cedarvale"
			"city":       "Toronto, ON"
			"subtitle":   "TTC Line 1 University · Line 5 Eglinton"
			"aliases":    ["cedarvale", "eglinton-west"]
			"isFeatured": true
			"feedStops": {
				"ttc": "13831"
			}
		},
		{
			"code":       "CATOR-SHY"
			"name":       "Sheppard-Yonge Station"
			"shortName":  "Sheppard-Yonge"
			"city":       "Toronto, ON"
			"subtitle":   "TTC Line 1 Yonge · Line 4 Sheppard"
			"aliases":    ["sheppard-yonge"]
			"isFeatured": true
			"feedStops": {
				"ttc": "13859"
			}
		},
		{
			"code":       "CATOR-DVP"
			"name":       "Downsview Park Station"
			"shortName":  "Downsview Park"
			"city":       "Toronto, ON"
			"subtitle":   "TTC Line 1 University · GO Barrie"
			"aliases":    ["downsview-park"]
			"isFeatured": true
			"feedStops": {
				"ttc":        "15664"
				"go-transit": "DW"
			}
		},
		{
			"code":       "CATOR-FNW"
			"name":       "Finch West Station"
			"shortName":  "Finch West"
			"city":       "Toronto, ON"
			"subtitle":   "TTC Line 1 University · Line 6 Finch West"
			"aliases":    ["finch-west"]
			"isFeatured": true
			"feedStops": {
				"ttc": "15658"
			}
		},
		{
			"code":       "CATOR-FIN"
			"name":       "Finch Station"
			"shortName":  "Finch"
			"city":       "Toronto, ON"
			"subtitle":   "TTC Line 1 Yonge Northern Terminus"
			"aliases":    ["finch-toronto"]
			"isFeatured": true
			"feedStops": {
				"ttc": "14111"
			}
		},
		{
			"code":       "CATOR-MTD"
			"name":       "Mount Dennis"
			"city":       "Toronto, ON"
			"subtitle":   "GO Kitchener · UP Express"
			"aliases":    ["mount-dennis"]
			"isFeatured": false
			"feedStops": {
				"go-transit": "MD"
				"up-express": "MD"
			}
		},
		{
			"code":       "CATOR-EXH"
			"name":       "Exhibition GO"
			"city":       "Toronto, ON"
			"subtitle":   "GO Lakeshore West"
			"aliases":    ["exhibition-go"]
			"isFeatured": false
			"feedStops": {
				"go-transit": "EX"
			}
		},
		{
			"code":       "CAVGN-VMC"
			"name":       "Vaughan Metropolitan Centre"
			"shortName":  "Vaughan Metro"
			"city":       "Vaughan, ON"
			"subtitle":   "TTC Line 1 Terminal"
			"aliases":    ["vaughan-metropolitan-centre", "vmc"]
			"isFeatured": true
			"feedStops": {
				"ttc": "15662"
			}
		},
		{
			"code":       "CAMIS-YYZ"
			"name":       "Toronto Pearson Airport (UP Express)"
			"shortName":  "Pearson YYZ"
			"city":       "Mississauga, ON"
			"subtitle":   "UP Express Terminal 1"
			"aliases":    ["pearson-airport", "yyz", "up-express-pearson"]
			"isFeatured": true
			"feedStops": {
				"up-express": "PA"
			}
		},
		{
			"code":       "CAOKV-OKV"
			"name":       "Oakville GO"
			"city":       "Oakville, ON"
			"subtitle":   "GO Lakeshore West · Amtrak Maple Leaf"
			"aliases":    ["oakville", "oakville-go", "usamr-okl"]
			"isFeatured": true
			"feedStops": {
				"go-transit": "OA"
				"amtrak":     "OKL"
			}
		},
		{
			"code":       "CABUL-ALD"
			"name":       "Aldershot GO"
			"city":       "Burlington, ON"
			"subtitle":   "GO Lakeshore West · Amtrak Maple Leaf"
			"aliases":    ["aldershot", "aldershot-go", "burlington-aldershot", "usamr-ast"]
			"isFeatured": false
			"feedStops": {
				"go-transit": "AL"
				"amtrak":     "AST"
			}
		},
		{
			"code":       "CAHAM-WRH"
			"name":       "West Harbour GO"
			"city":       "Hamilton, ON"
			"subtitle":   "GO Lakeshore West · Downtown Hamilton"
			"aliases":    ["west-harbour", "hamilton-on", "hamilton-west-harbour"]
			"isFeatured": true
			"feedStops": {
				"go-transit": "WR"
			}
		},
		{
			"code":       "CAOSH-OSH"
			"name":       "Durham College Oshawa GO"
			"shortName":  "Oshawa GO"
			"city":       "Oshawa, ON"
			"subtitle":   "GO Lakeshore East Terminus"
			"aliases":    ["oshawa", "oshawa-go"]
			"isFeatured": true
			"feedStops": {
				"go-transit": "OS"
			}
		},
		{
			"code":       "CASTC-SCA"
			"name":       "St. Catharines GO"
			"city":       "St. Catharines, ON"
			"subtitle":   "GO Lakeshore West · Amtrak Maple Leaf"
			"aliases":    ["st-catharines", "usamr-sca"]
			"isFeatured": false
			"feedStops": {
				"go-transit": "SCTH"
				"amtrak":     "SCA"
			}
		},
		{
			"code":       "CANIF-NFS"
			"name":       "Niagara Falls (ON)"
			"shortName":  "Niagara Falls ON"
			"city":       "Niagara Falls, ON"
			"subtitle":   "GO Lakeshore West · Amtrak Maple Leaf"
			"aliases":    ["niagara-falls-on", "niagara-falls-go", "usamr-nfs"]
			"isFeatured": true
			"feedStops": {
				"go-transit": "NI"
				"amtrak":     "NFS"
			}
		},
		{
			"code":       "CABMP-BR"
			"name":       "Brampton Innovation District GO"
			"shortName":  "Brampton GO"
			"city":       "Brampton, ON"
			"subtitle":   "GO Kitchener"
			"aliases":    ["brampton", "brampton-go"]
			"isFeatured": false
			"feedStops": {
				"go-transit": "BR"
			}
		},
		{
			"code":       "CAKTC-KI"
			"name":       "Kitchener GO"
			"city":       "Kitchener, ON"
			"subtitle":   "GO Kitchener Western Terminus"
			"aliases":    ["kitchener", "kitchener-go"]
			"isFeatured": true
			"feedStops": {
				"go-transit": "KI"
			}
		},
	]
	"featuredTrips": [
		{
			"origin": "CATOR-UN"
			"dest":   "CAMIS-YYZ"
		},
		{
			"origin": "CATOR-UN"
			"dest":   "CATOR-FIN"
		},
		{
			"origin": "CATOR-STG"
			"dest":   "CATOR-KEN"
		},
		{
			"origin": "CATOR-DWT"
			"dest":   "CATOR-SHY"
		},
		{
			"origin": "CATOR-CDN"
			"dest":   "CATOR-EGL"
		},
		{
			"origin": "CATOR-UN"
			"dest":   "CAVGN-VMC"
		},
		{
			"origin": "CATOR-UN"
			"dest":   "CAOKV-OKV"
		},
		{
			"origin": "CATOR-UN"
			"dest":   "CAHAM-WRH"
		},
		{
			"origin": "CATOR-UN"
			"dest":   "CAOSH-OSH"
		},
		{
			"origin": "CATOR-UN"
			"dest":   "CAKTC-KI"
		},
	]
}
