// Curated first-party neighborhoods, landmarks, airports, and international places.
// Extracted from scripts/build-geo-gazetteer.ts (US/CA) and config/geo/places.tsv (EU/JP).
package geo

#CuratedPlace: {
	kind:        "city" | "neighborhood" | "landmark" | "zip" | "fsa" | "postal"
	key:         string & !=""
	label:       string & !=""
	region:      string & !=""
	lat:         number & >=-90 & <=90
	lon:         number & >=-180 & <=180
	aliases?:    [...(string & !="")]
	population?: int & >=0
}

curatedPlaces: [...#CuratedPlace] & [
	{
		kind:    "neighborhood"
		key:     "mission-district"
		label:   "Mission District · San Francisco, CA"
		region:  "bay-area"
		lat:     37.75993
		lon:     -122.41914
		aliases: ["SF Mission", "The Mission", "Mission"]
	},
	{
		kind:    "neighborhood"
		key:     "castro-sf"
		label:   "The Castro · San Francisco, CA"
		region:  "bay-area"
		lat:     37.7609
		lon:     -122.435
		aliases: ["Castro", "SF Castro"]
	},
	{
		kind:    "neighborhood"
		key:     "soma-sf"
		label:   "SoMa · San Francisco, CA"
		region:  "bay-area"
		lat:     37.7785
		lon:     -122.4056
		aliases: ["South of Market", "SoMa SF"]
	},
	{
		kind:    "neighborhood"
		key:     "fidi-sf"
		label:   "Financial District · San Francisco, CA"
		region:  "bay-area"
		lat:     37.7946
		lon:     -122.3999
		aliases: ["Downtown SF", "FiDi SF"]
	},
	{
		kind:    "neighborhood"
		key:     "sunset-sf"
		label:   "Sunset District · San Francisco, CA"
		region:  "bay-area"
		lat:     37.7544
		lon:     -122.4945
		aliases: ["Inner Sunset", "Outer Sunset"]
	},
	{
		kind:    "neighborhood"
		key:     "richmond-district-sf"
		label:   "Richmond District · San Francisco, CA"
		region:  "bay-area"
		lat:     37.7798
		lon:     -122.4828
		aliases: ["Inner Richmond", "Outer Richmond"]
	},
	{
		kind:    "neighborhood"
		key:     "temescal-oakland"
		label:   "Temescal · Oakland, CA"
		region:  "bay-area"
		lat:     37.8344
		lon:     -122.2647
		aliases: ["Temescal Oakland"]
	},
	{
		kind:    "neighborhood"
		key:     "rockridge-oakland"
		label:   "Rockridge · Oakland, CA"
		region:  "bay-area"
		lat:     37.8446
		lon:     -122.2516
		aliases: ["Rockridge Oakland"]
	},
	{
		kind:    "landmark"
		key:     "uc-berkeley"
		label:   "UC Berkeley · Berkeley, CA"
		region:  "bay-area"
		lat:     37.8719
		lon:     -122.2585
		aliases: ["Cal Berkeley", "Downtown Berkeley"]
	},
	{
		kind:    "landmark"
		key:     "sfo-airport"
		label:   "San Francisco International Airport (SFO)"
		region:  "bay-area"
		lat:     37.616
		lon:     -122.3924
		aliases: ["SFO"]
	},
	{
		kind:    "neighborhood"
		key:     "midtown-manhattan"
		label:   "Midtown · New York, NY"
		region:  "nyc"
		lat:     40.7549
		lon:     -73.984
		aliases: ["NYC Midtown", "Midtown Manhattan", "Midtown NYC"]
	},
	{
		kind:    "neighborhood"
		key:     "lower-manhattan"
		label:   "Financial District · New York, NY"
		region:  "nyc"
		lat:     40.7075
		lon:     -74.0113
		aliases: ["Lower Manhattan", "FiDi NYC", "Wall Street"]
	},
	{
		kind:    "neighborhood"
		key:     "chelsea-nyc"
		label:   "Chelsea · New York, NY"
		region:  "nyc"
		lat:     40.7465
		lon:     -74.0014
		aliases: ["Chelsea Manhattan"]
	},
	{
		kind:    "neighborhood"
		key:     "upper-west-side"
		label:   "Upper West Side · New York, NY"
		region:  "nyc"
		lat:     40.787
		lon:     -73.9754
		aliases: ["UWS", "Upper West Side Manhattan"]
	},
	{
		kind:    "neighborhood"
		key:     "upper-east-side"
		label:   "Upper East Side · New York, NY"
		region:  "nyc"
		lat:     40.7736
		lon:     -73.9566
		aliases: ["UES", "Upper East Side Manhattan"]
	},
	{
		kind:    "neighborhood"
		key:     "williamsburg-brooklyn"
		label:   "Williamsburg · Brooklyn, NY"
		region:  "nyc"
		lat:     40.7128
		lon:     -73.9571
		aliases: ["Williamsburg"]
	},
	{
		kind:    "neighborhood"
		key:     "downtown-brooklyn"
		label:   "Downtown Brooklyn · Brooklyn, NY"
		region:  "nyc"
		lat:     40.6929
		lon:     -73.9875
		aliases: ["Brooklyn Downtown"]
	},
	{
		kind:    "neighborhood"
		key:     "park-slope-brooklyn"
		label:   "Park Slope · Brooklyn, NY"
		region:  "nyc"
		lat:     40.6721
		lon:     -73.9815
		aliases: ["Park Slope"]
	},
	{
		kind:    "neighborhood"
		key:     "astoria-queens"
		label:   "Astoria · Queens, NY"
		region:  "nyc"
		lat:     40.7644
		lon:     -73.9235
		aliases: ["Astoria"]
	},
	{
		kind:    "neighborhood"
		key:     "long-island-city"
		label:   "Long Island City · Queens, NY"
		region:  "nyc"
		lat:     40.7447
		lon:     -73.9485
		aliases: ["LIC"]
	},
	{
		kind:    "neighborhood"
		key:     "jackson-heights-queens"
		label:   "Jackson Heights · Queens, NY"
		region:  "nyc"
		lat:     40.7557
		lon:     -73.8831
		aliases: ["Jackson Heights"]
	},
	{
		kind:    "landmark"
		key:     "jfk-airport"
		label:   "John F. Kennedy International Airport (JFK)"
		region:  "nyc"
		lat:     40.6413
		lon:     -73.7781
		aliases: ["JFK"]
	},
	{
		kind:    "neighborhood"
		key:     "logan-square"
		label:   "Logan Square · Chicago, IL"
		region:  "chicago"
		lat:     41.92337
		lon:     -87.69922
		aliases: ["Chicago Logan Sq", "Logan Sq"]
	},
	{
		kind:    "neighborhood"
		key:     "the-loop-chicago"
		label:   "The Loop · Chicago, IL"
		region:  "chicago"
		lat:     41.8818
		lon:     -87.6298
		aliases: ["Chicago Loop", "Downtown Chicago"]
	},
	{
		kind:    "neighborhood"
		key:     "wicker-park-chicago"
		label:   "Wicker Park · Chicago, IL"
		region:  "chicago"
		lat:     41.9088
		lon:     -87.6796
		aliases: ["Wicker Park"]
	},
	{
		kind:    "neighborhood"
		key:     "lincoln-park-chicago"
		label:   "Lincoln Park · Chicago, IL"
		region:  "chicago"
		lat:     41.9214
		lon:     -87.6513
		aliases: ["Lincoln Park"]
	},
	{
		kind:    "neighborhood"
		key:     "lakeview-chicago"
		label:   "Lakeview · Chicago, IL"
		region:  "chicago"
		lat:     41.9436
		lon:     -87.6584
		aliases: ["Lakeview"]
	},
	{
		kind:    "neighborhood"
		key:     "west-loop-chicago"
		label:   "West Loop · Chicago, IL"
		region:  "chicago"
		lat:     41.8842
		lon:     -87.6502
		aliases: ["West Loop", "Fulton Market"]
	},
	{
		kind:    "neighborhood"
		key:     "hyde-park-chicago"
		label:   "Hyde Park · Chicago, IL"
		region:  "chicago"
		lat:     41.7943
		lon:     -87.5907
		aliases: ["Hyde Park Chicago", "UChicago"]
	},
	{
		kind:    "neighborhood"
		key:     "pilsen-chicago"
		label:   "Pilsen · Chicago, IL"
		region:  "chicago"
		lat:     41.8565
		lon:     -87.6561
		aliases: ["Pilsen"]
	},
	{
		kind:    "landmark"
		key:     "ohare-airport"
		label:   "O'Hare International Airport (ORD)"
		region:  "chicago"
		lat:     41.9742
		lon:     -87.9073
		aliases: ["ORD", "O'Hare"]
	},
	{
		kind:    "neighborhood"
		key:     "back-bay-boston"
		label:   "Back Bay · Boston, MA"
		region:  "boston"
		lat:     42.3503
		lon:     -71.081
		aliases: ["Back Bay"]
	},
	{
		kind:    "neighborhood"
		key:     "fenway-boston"
		label:   "Fenway · Boston, MA"
		region:  "boston"
		lat:     42.3429
		lon:     -71.1003
		aliases: ["Fenway Kenmore", "Kenmore"]
	},
	{
		kind:    "neighborhood"
		key:     "seaport-boston"
		label:   "Seaport District · Boston, MA"
		region:  "boston"
		lat:     42.3519
		lon:     -71.045
		aliases: ["Boston Seaport", "South Boston Waterfront"]
	},
	{
		kind:    "neighborhood"
		key:     "harvard-square"
		label:   "Harvard Square · Cambridge, MA"
		region:  "boston"
		lat:     42.3736
		lon:     -71.119
		aliases: ["Harvard Sq"]
	},
	{
		kind:    "neighborhood"
		key:     "kendall-square"
		label:   "Kendall Square · Cambridge, MA"
		region:  "boston"
		lat:     42.3625
		lon:     -71.0862
		aliases: ["Kendall MIT"]
	},
	{
		kind:    "neighborhood"
		key:     "davis-square"
		label:   "Davis Square · Somerville, MA"
		region:  "boston"
		lat:     42.3967
		lon:     -71.1224
		aliases: ["Davis Sq"]
	},
	{
		kind:    "landmark"
		key:     "logan-airport"
		label:   "Boston Logan International Airport (BOS)"
		region:  "boston"
		lat:     42.3656
		lon:     -71.0096
		aliases: ["Logan Airport", "BOS"]
	},
	{
		kind:    "neighborhood"
		key:     "dupont-circle"
		label:   "Dupont Circle · Washington, DC"
		region:  "dc-baltimore"
		lat:     38.9097
		lon:     -77.0434
		aliases: ["Dupont Circle"]
	},
	{
		kind:    "neighborhood"
		key:     "capitol-hill-dc"
		label:   "Capitol Hill · Washington, DC"
		region:  "dc-baltimore"
		lat:     38.886
		lon:     -76.9996
		aliases: ["Capitol Hill DC"]
	},
	{
		kind:    "neighborhood"
		key:     "navy-yard-dc"
		label:   "Navy Yard · Washington, DC"
		region:  "dc-baltimore"
		lat:     38.8765
		lon:     -77.0033
		aliases: ["Navy Yard"]
	},
	{
		kind:    "neighborhood"
		key:     "u-street-dc"
		label:   "U Street / Shaw · Washington, DC"
		region:  "dc-baltimore"
		lat:     38.917
		lon:     -77.0289
		aliases: ["U Street", "Shaw DC"]
	},
	{
		kind:    "neighborhood"
		key:     "clarendon-arlington"
		label:   "Clarendon · Arlington, VA"
		region:  "dc-baltimore"
		lat:     38.8865
		lon:     -77.0947
		aliases: ["Clarendon"]
	},
	{
		kind:    "neighborhood"
		key:     "inner-harbor-baltimore"
		label:   "Inner Harbor · Baltimore, MD"
		region:  "dc-baltimore"
		lat:     39.2858
		lon:     -76.6131
		aliases: ["Downtown Baltimore", "Inner Harbor"]
	},
	{
		kind:    "landmark"
		key:     "dca-airport"
		label:   "Reagan National Airport (DCA)"
		region:  "dc-baltimore"
		lat:     38.8512
		lon:     -77.0402
		aliases: ["DCA", "National Airport"]
	},
	{
		kind:    "neighborhood"
		key:     "center-city-philly"
		label:   "Center City · Philadelphia, PA"
		region:  "philadelphia"
		lat:     39.9526
		lon:     -75.1652
		aliases: ["Center City", "Downtown Philadelphia"]
	},
	{
		kind:    "neighborhood"
		key:     "university-city-philly"
		label:   "University City · Philadelphia, PA"
		region:  "philadelphia"
		lat:     39.9522
		lon:     -75.1932
		aliases: ["University City", "UPenn"]
	},
	{
		kind:    "neighborhood"
		key:     "fishtown-philly"
		label:   "Fishtown · Philadelphia, PA"
		region:  "philadelphia"
		lat:     39.972
		lon:     -75.1342
		aliases: ["Fishtown"]
	},
	{
		kind:    "neighborhood"
		key:     "south-philly"
		label:   "South Philadelphia · Philadelphia, PA"
		region:  "philadelphia"
		lat:     39.927
		lon:     -75.168
		aliases: ["South Philly"]
	},
	{
		kind:    "neighborhood"
		key:     "old-city-philly"
		label:   "Old City · Philadelphia, PA"
		region:  "philadelphia"
		lat:     39.9502
		lon:     -75.1445
		aliases: ["Old City"]
	},
	{
		kind:    "landmark"
		key:     "phl-airport"
		label:   "Philadelphia International Airport (PHL)"
		region:  "philadelphia"
		lat:     39.8744
		lon:     -75.2424
		aliases: ["PHL"]
	},
	{
		kind:    "neighborhood"
		key:     "downtown-la"
		label:   "Downtown Los Angeles, CA"
		region:  "los-angeles"
		lat:     34.0407
		lon:     -118.2468
		aliases: ["DTLA", "Downtown LA"]
	},
	{
		kind:    "neighborhood"
		key:     "koreatown-la"
		label:   "Koreatown · Los Angeles, CA"
		region:  "los-angeles"
		lat:     34.0597
		lon:     -118.3009
		aliases: ["Koreatown", "K-Town LA"]
	},
	{
		kind:    "neighborhood"
		key:     "hollywood-la"
		label:   "Hollywood · Los Angeles, CA"
		region:  "los-angeles"
		lat:     34.0983
		lon:     -118.3267
		aliases: ["Hollywood"]
	},
	{
		kind:    "neighborhood"
		key:     "silver-lake-la"
		label:   "Silver Lake · Los Angeles, CA"
		region:  "los-angeles"
		lat:     34.0869
		lon:     -118.2702
		aliases: ["Silver Lake"]
	},
	{
		kind:    "neighborhood"
		key:     "westwood-la"
		label:   "Westwood / UCLA · Los Angeles, CA"
		region:  "los-angeles"
		lat:     34.0635
		lon:     -118.4455
		aliases: ["Westwood", "UCLA"]
	},
	{
		kind:    "landmark"
		key:     "lax-airport"
		label:   "Los Angeles International Airport (LAX)"
		region:  "los-angeles"
		lat:     33.9416
		lon:     -118.4085
		aliases: ["LAX"]
	},
	{
		kind:    "neighborhood"
		key:     "downtown-toronto"
		label:   "Downtown Toronto, ON"
		region:  "toronto"
		lat:     43.6532
		lon:     -79.3832
		aliases: ["Financial District Toronto"]
	},
	{
		kind:    "neighborhood"
		key:     "the-annex-toronto"
		label:   "The Annex · Toronto, ON"
		region:  "toronto"
		lat:     43.6696
		lon:     -79.4038
		aliases: ["The Annex", "Annex Toronto"]
	},
	{
		kind:    "neighborhood"
		key:     "liberty-village-toronto"
		label:   "Liberty Village · Toronto, ON"
		region:  "toronto"
		lat:     43.6383
		lon:     -79.4202
		aliases: ["Liberty Village"]
	},
	{
		kind:    "neighborhood"
		key:     "yorkville-toronto"
		label:   "Yorkville · Toronto, ON"
		region:  "toronto"
		lat:     43.6709
		lon:     -79.3933
		aliases: ["Yorkville", "Bloor-Yorkville"]
	},
	{
		kind:    "neighborhood"
		key:     "leslieville-toronto"
		label:   "Leslieville · Toronto, ON"
		region:  "toronto"
		lat:     43.6626
		lon:     -79.3357
		aliases: ["Leslieville"]
	},
	{
		kind:    "landmark"
		key:     "pearson-airport"
		label:   "Toronto Pearson International Airport (YYZ)"
		region:  "toronto"
		lat:     43.6777
		lon:     -79.6248
		aliases: ["YYZ", "Pearson Airport"]
	},
	{
		kind:    "neighborhood"
		key:     "capitol-hill-seattle"
		label:   "Capitol Hill · Seattle, WA"
		region:  "seattle"
		lat:     47.6253
		lon:     -122.3222
		aliases: ["Capitol Hill Seattle"]
	},
	{
		kind:    "neighborhood"
		key:     "ballard-seattle"
		label:   "Ballard · Seattle, WA"
		region:  "seattle"
		lat:     47.6687
		lon:     -122.3845
		aliases: ["Ballard"]
	},
	{
		kind:    "neighborhood"
		key:     "u-district-seattle"
		label:   "University District · Seattle, WA"
		region:  "seattle"
		lat:     47.6615
		lon:     -122.3131
		aliases: ["U District", "UW Seattle"]
	},
	{
		kind:    "neighborhood"
		key:     "belltown-seattle"
		label:   "Belltown · Seattle, WA"
		region:  "seattle"
		lat:     47.6146
		lon:     -122.3452
		aliases: ["Belltown"]
	},
	{
		kind:    "neighborhood"
		key:     "columbia-city-seattle"
		label:   "Columbia City · Seattle, WA"
		region:  "seattle"
		lat:     47.5593
		lon:     -122.2865
		aliases: ["Columbia City"]
	},
	{
		kind:    "landmark"
		key:     "seatac-airport"
		label:   "Seattle-Tacoma International Airport (SEA)"
		region:  "seattle"
		lat:     47.4502
		lon:     -122.3088
		aliases: ["Sea-Tac", "SeaTac"]
	},
	{
		kind:    "neighborhood"
		key:     "plateau-mont-royal"
		label:   "Plateau-Mont-Royal · Montreal, QC"
		region:  "montreal"
		lat:     45.5225
		lon:     -73.5718
		aliases: ["Le Plateau", "Plateau Montreal"]
	},
	{
		kind:    "neighborhood"
		key:     "mile-end-montreal"
		label:   "Mile End · Montreal, QC"
		region:  "montreal"
		lat:     45.5245
		lon:     -73.5993
		aliases: ["Mile End"]
	},
	{
		kind:    "neighborhood"
		key:     "old-montreal"
		label:   "Old Montreal · Montreal, QC"
		region:  "montreal"
		lat:     45.5048
		lon:     -73.5535
		aliases: ["Vieux-Montreal", "Vieux-Montréal"]
	},
	{
		kind:    "neighborhood"
		key:     "downtown-montreal"
		label:   "Downtown Montreal, QC"
		region:  "montreal"
		lat:     45.5017
		lon:     -73.5673
		aliases: ["Centre-Ville Montreal"]
	},
	{
		kind:    "neighborhood"
		key:     "griffintown-montreal"
		label:   "Griffintown · Montreal, QC"
		region:  "montreal"
		lat:     45.4922
		lon:     -73.5594
		aliases: ["Griffintown"]
	},
	{
		kind:    "landmark"
		key:     "yul-airport"
		label:   "Montréal-Trudeau International Airport (YUL)"
		region:  "montreal"
		lat:     45.4706
		lon:     -73.7408
		aliases: ["YUL", "Dorval Airport"]
	},
	{
		kind:    "landmark"
		key:     "pdx-airport"
		label:   "Portland International Airport (PDX)"
		region:  "portland"
		lat:     45.58758
		lon:     -122.5931
		aliases: ["PDX"]
	},
	{
		kind:    "neighborhood"
		key:     "downtown-portland"
		label:   "Downtown Portland, OR"
		region:  "portland"
		lat:     45.5185
		lon:     -122.67915
		aliases: ["Pioneer Square Portland"]
	},
	{
		kind:    "landmark"
		key:     "den-airport"
		label:   "Denver International Airport (DEN)"
		region:  "denver"
		lat:     39.84791
		lon:     -104.67394
		aliases: ["DEN", "DIA"]
	},
	{
		kind:    "neighborhood"
		key:     "lodo-denver"
		label:   "Downtown Denver / Union Station, CO"
		region:  "denver"
		lat:     39.75434
		lon:     -105.00214
		aliases: ["LoDo", "Downtown Denver"]
	},
	{
		kind:    "landmark"
		key:     "msp-airport"
		label:   "Minneapolis–Saint Paul International Airport (MSP)"
		region:  "minneapolis"
		lat:     44.88077
		lon:     -93.205
		aliases: ["MSP"]
	},
	{
		kind:    "landmark"
		key:     "mall-of-america"
		label:   "Mall of America · Bloomington, MN"
		region:  "minneapolis"
		lat:     44.85428
		lon:     -93.23888
		aliases: ["MOA"]
	},
	{
		kind:    "neighborhood"
		key:     "downtown-minneapolis"
		label:   "Downtown Minneapolis, MN"
		region:  "minneapolis"
		lat:     44.97854
		lon:     -93.26996
		aliases: ["Nicollet Mall", "Target Field"]
	},
	{
		kind:    "neighborhood"
		key:     "downtown-saint-paul"
		label:   "Downtown Saint Paul, MN"
		region:  "minneapolis"
		lat:     44.94821
		lon:     -93.08674
		aliases: ["Union Depot", "St Paul"]
	},
	{
		kind:    "landmark"
		key:     "atl-airport"
		label:   "Hartsfield-Jackson Atlanta International Airport (ATL)"
		region:  "atlanta"
		lat:     33.64081
		lon:     -84.44621
		aliases: ["ATL", "Hartsfield-Jackson"]
	},
	{
		kind:    "neighborhood"
		key:     "downtown-atlanta"
		label:   "Downtown Atlanta / Five Points, GA"
		region:  "atlanta"
		lat:     33.75387
		lon:     -84.39157
		aliases: ["Five Points ATL"]
	},
	{
		kind:    "neighborhood"
		key:     "midtown-atlanta"
		label:   "Midtown · Atlanta, GA"
		region:  "atlanta"
		lat:     33.78107
		lon:     -84.38632
		aliases: ["Midtown ATL"]
	},
	{
		kind:    "landmark"
		key:     "san-airport"
		label:   "San Diego International Airport (SAN)"
		region:  "san-diego"
		lat:     32.7338
		lon:     -117.1933
		aliases: ["SAN", "Lindbergh Field"]
	},
	{
		kind:    "neighborhood"
		key:     "downtown-san-diego"
		label:   "Downtown San Diego / Santa Fe Depot, CA"
		region:  "san-diego"
		lat:     32.71764
		lon:     -117.16983
		aliases: ["Santa Fe Depot", "Old Town San Diego"]
	},
	{
		kind:    "landmark"
		key:     "yvr-airport"
		label:   "Vancouver International Airport (YVR)"
		region:  "vancouver"
		lat:     49.19417
		lon:     -123.17827
		aliases: ["YVR"]
	},
	{
		kind:    "neighborhood"
		key:     "downtown-vancouver"
		label:   "Downtown Vancouver / Waterfront, BC"
		region:  "vancouver"
		lat:     49.28569
		lon:     -123.11177
		aliases: ["Waterfront Vancouver"]
	},
	{
		kind:    "landmark"
		key:     "yow-airport"
		label:   "Ottawa International Airport (YOW)"
		region:  "ottawa"
		lat:     45.3234
		lon:     -75.66817
		aliases: ["YOW"]
	},
	{
		kind:    "neighborhood"
		key:     "downtown-ottawa"
		label:   "Downtown Ottawa / Parliament, ON"
		region:  "ottawa"
		lat:     45.42134
		lon:     -75.69899
		aliases: ["Parliament Ottawa", "Rideau Centre"]
	},
	{
		kind:    "city"
		key:     "tokyo-jp"
		label:   "Tokyo, Japan"
		region:  "japan"
		lat:     35.6762
		lon:     139.6503
		aliases: ["東京", "Tokyo"]
	},
	{
		kind:    "city"
		key:     "shinjuku-jp"
		label:   "Shinjuku, Tokyo"
		region:  "japan"
		lat:     35.6896
		lon:     139.6917
		aliases: ["新宿"]
	},
	{
		kind:    "city"
		key:     "shibuya-jp"
		label:   "Shibuya, Tokyo"
		region:  "japan"
		lat:     35.658
		lon:     139.7016
		aliases: ["渋谷"]
	},
	{
		kind:    "city"
		key:     "minato-jp"
		label:   "Minato, Tokyo"
		region:  "japan"
		lat:     35.6581
		lon:     139.7515
		aliases: ["港区", "Shimbashi", "Roppongi"]
	},
	{
		kind:    "city"
		key:     "chiyoda-jp"
		label:   "Chiyoda, Tokyo"
		region:  "japan"
		lat:     35.694
		lon:     139.7536
		aliases: ["千代田区", "Otemachi", "Jimbocho"]
	},
	{
		kind:    "city"
		key:     "taito-jp"
		label:   "Taito, Tokyo"
		region:  "japan"
		lat:     35.7126
		lon:     139.78
		aliases: ["台東区", "Asakusa", "Ueno"]
	},
	{
		kind:    "city"
		key:     "chuo-jp"
		label:   "Chuo, Tokyo"
		region:  "japan"
		lat:     35.6707
		lon:     139.772
		aliases: ["中央区", "Ginza", "Nihombashi"]
	},
	{
		kind:    "city"
		key:     "sumida-jp"
		label:   "Sumida, Tokyo"
		region:  "japan"
		lat:     35.7107
		lon:     139.8015
		aliases: ["墨田区", "Oshiage"]
	},
	{
		kind:    "city"
		key:     "meguro-jp"
		label:   "Meguro, Tokyo"
		region:  "japan"
		lat:     35.6415
		lon:     139.6982
		aliases: ["目黒区"]
	},
	{
		kind:    "city"
		key:     "arakawa-jp"
		label:   "Arakawa, Tokyo"
		region:  "japan"
		lat:     35.7361
		lon:     139.7834
		aliases: ["荒川区", "Nippori"]
	},
	{
		kind:    "city"
		key:     "kyoto-jp"
		label:   "Kyoto, Japan"
		region:  "japan"
		lat:     35.0116
		lon:     135.7681
		aliases: ["京都"]
	},
	{
		kind:    "city"
		key:     "osaka-jp"
		label:   "Osaka, Japan"
		region:  "japan"
		lat:     34.6937
		lon:     135.5023
		aliases: ["大阪"]
	},
	{
		kind:    "postal"
		key:     "100-0005"
		label:   "100-0005 · Marunouchi, Tokyo"
		region:  "japan"
		lat:     35.6812
		lon:     139.7671
		aliases: ["Tokyo Station"]
	},
	{
		kind:   "postal"
		key:    "160-0022"
		label:  "160-0022 · Shinjuku, Tokyo"
		region: "japan"
		lat:    35.6909
		lon:    139.7005
	},
	{
		kind:   "postal"
		key:    "105-0004"
		label:  "105-0004 · Shimbashi, Tokyo"
		region: "japan"
		lat:    35.6664
		lon:    139.7583
	},
	{
		kind:   "postal"
		key:    "111-0032"
		label:  "111-0032 · Asakusa, Tokyo"
		region: "japan"
		lat:    35.7119
		lon:    139.7983
	},
	{
		kind:   "postal"
		key:    "106-0032"
		label:  "106-0032 · Roppongi, Tokyo"
		region: "japan"
		lat:    35.6628
		lon:    139.7314
	},
	{
		kind:    "city"
		key:     "zurich-ch"
		label:   "Zürich, Switzerland"
		region:  "switzerland"
		lat:     47.3769
		lon:     8.5417
		aliases: ["Zurich", "Zuerich"]
	},
	{
		kind:    "city"
		key:     "bern-ch"
		label:   "Bern, Switzerland"
		region:  "switzerland"
		lat:     46.948
		lon:     7.4474
		aliases: ["Berne"]
	},
	{
		kind:    "city"
		key:     "basel-ch"
		label:   "Basel, Switzerland"
		region:  "switzerland"
		lat:     47.5596
		lon:     7.5886
		aliases: ["Bâle"]
	},
	{
		kind:    "city"
		key:     "geneva-ch"
		label:   "Genève, Switzerland"
		region:  "switzerland"
		lat:     46.2044
		lon:     6.1432
		aliases: ["Geneva", "Geneve"]
	},
	{
		kind:   "city"
		key:    "lausanne-ch"
		label:  "Lausanne, Switzerland"
		region: "switzerland"
		lat:    46.5197
		lon:    6.6323
	},
	{
		kind:    "city"
		key:     "lucerne-ch"
		label:   "Luzern, Switzerland"
		region:  "switzerland"
		lat:     47.0502
		lon:     8.3093
		aliases: ["Lucerne"]
	},
	{
		kind:   "city"
		key:    "winterthur-ch"
		label:  "Winterthur, Switzerland"
		region: "switzerland"
		lat:    47.4988
		lon:    8.7237
	},
	{
		kind:    "city"
		key:     "st-gallen-ch"
		label:   "St. Gallen, Switzerland"
		region:  "switzerland"
		lat:     47.4245
		lon:     9.3767
		aliases: ["Saint-Gall"]
	},
	{
		kind:   "city"
		key:    "lugano-ch"
		label:  "Lugano, Switzerland"
		region: "switzerland"
		lat:    46.0037
		lon:    8.9511
	},
	{
		kind:   "postal"
		key:    "8001"
		label:  "8001 · Zürich"
		region: "switzerland"
		lat:    47.3724
		lon:    8.5423
	},
	{
		kind:   "postal"
		key:    "3011"
		label:  "3011 · Bern"
		region: "switzerland"
		lat:    46.9488
		lon:    7.4391
	},
	{
		kind:   "postal"
		key:    "4051"
		label:  "4051 · Basel"
		region: "switzerland"
		lat:    47.5515
		lon:    7.5897
	},
	{
		kind:   "postal"
		key:    "1201"
		label:  "1201 · Genève"
		region: "switzerland"
		lat:    46.2102
		lon:    6.1424
	},
	{
		kind:   "postal"
		key:    "1003"
		label:  "1003 · Lausanne"
		region: "switzerland"
		lat:    46.5197
		lon:    6.6291
	},
	{
		kind:   "postal"
		key:    "6003"
		label:  "6003 · Luzern"
		region: "switzerland"
		lat:    47.0499
		lon:    8.308
	},
	{
		kind:   "city"
		key:    "paris-fr"
		label:  "Paris, France"
		region: "france"
		lat:    48.8566
		lon:    2.3522
	},
	{
		kind:   "city"
		key:    "lyon-fr"
		label:  "Lyon, France"
		region: "france"
		lat:    45.764
		lon:    4.8357
	},
	{
		kind:   "city"
		key:    "marseille-fr"
		label:  "Marseille, France"
		region: "france"
		lat:    43.2965
		lon:    5.3698
	},
	{
		kind:   "city"
		key:    "bordeaux-fr"
		label:  "Bordeaux, France"
		region: "france"
		lat:    44.8378
		lon:    -0.5792
	},
	{
		kind:   "city"
		key:    "lille-fr"
		label:  "Lille, France"
		region: "france"
		lat:    50.6292
		lon:    3.0573
	},
	{
		kind:   "city"
		key:    "strasbourg-fr"
		label:  "Strasbourg, France"
		region: "france"
		lat:    48.5734
		lon:    7.7521
	},
	{
		kind:   "city"
		key:    "toulouse-fr"
		label:  "Toulouse, France"
		region: "france"
		lat:    43.6047
		lon:    1.4442
	},
	{
		kind:   "city"
		key:    "nice-fr"
		label:  "Nice, France"
		region: "france"
		lat:    43.7102
		lon:    7.262
	},
	{
		kind:   "city"
		key:    "nantes-fr"
		label:  "Nantes, France"
		region: "france"
		lat:    47.2184
		lon:    -1.5536
	},
	{
		kind:    "city"
		key:     "roissy-fr"
		label:   "Roissy-en-France, France"
		region:  "france"
		lat:     49.0097
		lon:     2.5479
		aliases: ["CDG"]
	},
	{
		kind:   "postal"
		key:    "75001"
		label:  "75001 · Paris 1er (Châtelet)"
		region: "france"
		lat:    48.8617
		lon:    2.347
	},
	{
		kind:   "postal"
		key:    "75010"
		label:  "75010 · Paris 10e (Gare du Nord / Est)"
		region: "france"
		lat:    48.8768
		lon:    2.3584
	},
	{
		kind:   "postal"
		key:    "75012"
		label:  "75012 · Paris 12e (Gare de Lyon)"
		region: "france"
		lat:    48.8448
		lon:    2.3735
	},
	{
		kind:   "postal"
		key:    "75015"
		label:  "75015 · Paris 15e (Montparnasse)"
		region: "france"
		lat:    48.8412
		lon:    2.3205
	},
	{
		kind:   "postal"
		key:    "69003"
		label:  "69003 · Lyon Part-Dieu"
		region: "france"
		lat:    45.7606
		lon:    4.8594
	},
	{
		kind:   "postal"
		key:    "13001"
		label:  "13001 · Marseille Saint-Charles"
		region: "france"
		lat:    43.3027
		lon:    5.3804
	},
	{
		kind:   "city"
		key:    "berlin-de"
		label:  "Berlin, Germany"
		region: "germany"
		lat:    52.52
		lon:    13.405
	},
	{
		kind:    "city"
		key:     "munich-de"
		label:   "München, Germany"
		region:  "germany"
		lat:     48.1351
		lon:     11.582
		aliases: ["Munich", "Muenchen"]
	},
	{
		kind:    "city"
		key:     "frankfurt-de"
		label:   "Frankfurt am Main, Germany"
		region:  "germany"
		lat:     50.1109
		lon:     8.6821
		aliases: ["Frankfurt"]
	},
	{
		kind:   "city"
		key:    "hamburg-de"
		label:  "Hamburg, Germany"
		region: "germany"
		lat:    53.5511
		lon:    9.9937
	},
	{
		kind:    "city"
		key:     "cologne-de"
		label:   "Köln, Germany"
		region:  "germany"
		lat:     50.9375
		lon:     6.9603
		aliases: ["Cologne", "Koeln"]
	},
	{
		kind:    "city"
		key:     "hanover-de"
		label:   "Hannover, Germany"
		region:  "germany"
		lat:     52.3759
		lon:     9.732
		aliases: ["Hanover"]
	},
	{
		kind:   "city"
		key:    "leipzig-de"
		label:  "Leipzig, Germany"
		region: "germany"
		lat:    51.3397
		lon:    12.3731
	},
	{
		kind:    "city"
		key:     "dusseldorf-de"
		label:   "Düsseldorf, Germany"
		region:  "germany"
		lat:     51.2277
		lon:     6.7735
		aliases: ["Dusseldorf"]
	},
	{
		kind:   "city"
		key:    "potsdam-de"
		label:  "Potsdam, Germany"
		region: "germany"
		lat:    52.3906
		lon:    13.0645
	},
	{
		kind:    "city"
		key:     "schonefeld-de"
		label:   "Schönefeld, Germany"
		region:  "germany"
		lat:     52.3879
		lon:     13.5162
		aliases: ["Schoenefeld", "BER"]
	},
	{
		kind:   "city"
		key:    "stuttgart-de"
		label:  "Stuttgart, Germany"
		region: "germany"
		lat:    48.7758
		lon:    9.1829
	},
	{
		kind:   "postal"
		key:    "10117"
		label:  "10117 · Berlin-Mitte (Friedrichstraße)"
		region: "germany"
		lat:    52.5202
		lon:    13.3869
	},
	{
		kind:   "postal"
		key:    "10557"
		label:  "10557 · Berlin-Tiergarten (Berlin Hbf)"
		region: "germany"
		lat:    52.5251
		lon:    13.3694
	},
	{
		kind:   "postal"
		key:    "14473"
		label:  "14473 · Potsdam Hbf"
		region: "germany"
		lat:    52.3915
		lon:    13.0672
	},
	{
		kind:   "postal"
		key:    "80335"
		label:  "80335 · München Hbf"
		region: "germany"
		lat:    48.1403
		lon:    11.5596
	},
	{
		kind:   "postal"
		key:    "60329"
		label:  "60329 · Frankfurt (Main) Hbf"
		region: "germany"
		lat:    50.1071
		lon:    8.6638
	},
	{
		kind:   "postal"
		key:    "20099"
		label:  "20099 · Hamburg Hbf"
		region: "germany"
		lat:    53.5528
		lon:    10.0079
	},
	{
		kind:   "postal"
		key:    "50667"
		label:  "50667 · Köln Hbf"
		region: "germany"
		lat:    50.943
		lon:    6.9587
	},
]
