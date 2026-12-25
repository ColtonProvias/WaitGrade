package regions

regions: "japan": {
	region: "japan"
	crosswalks: [
		{
			code:       "JPTYO-SHJ"
			name:       "Shinjuku (新宿)"
			shortName:  "Shinjuku"
			city:       "Tokyo, Japan"
			isFeatured: true
			aliases:    ["shinjuku", "s-01", "e-27", "新宿"]
			feedStops: {
				"toei-rail": ["301", "428"]
			}
		},
		{
			code:       "JPTYO-SHB"
			name:       "Shimbashi (新橋)"
			shortName:  "Shimbashi"
			city:       "Tokyo, Japan"
			isFeatured: true
			aliases:    ["shimbashi", "a-10", "新橋"]
			feedStops: {
				"toei-rail": "110"
			}
		},
		{
			code:       "JPTYO-DMN"
			name:       "Daimon (大門)"
			shortName:  "Daimon"
			city:       "Tokyo, Japan"
			isFeatured: true
			aliases:    ["daimon", "a-09", "e-20", "大門"]
			feedStops: {
				"toei-rail": ["109", "421"]
			}
		},
		{
			code:       "JPTYO-NHB"
			name:       "Nihombashi (日本橋)"
			shortName:  "Nihombashi"
			city:       "Tokyo, Japan"
			isFeatured: false
			aliases:    ["nihombashi", "a-13", "日本橋"]
			feedStops: {
				"toei-rail": "113"
			}
		},
		{
			code:       "JPTYO-ASK"
			name:       "Asakusa (浅草)"
			shortName:  "Asakusa"
			city:       "Tokyo, Japan"
			isFeatured: true
			aliases:    ["asakusa", "a-18", "浅草"]
			feedStops: {
				"toei-rail": "118"
			}
		},
		{
			code:       "JPTYO-OSH"
			name:       "Oshiage (押上)"
			shortName:  "Oshiage"
			city:       "Tokyo, Japan"
			isFeatured: true
			aliases:    ["oshiage", "skytree", "a-20", "押上"]
			feedStops: {
				"toei-rail": "120"
			}
		},
		{
			code:       "JPTYO-JBC"
			name:       "Jimbocho (神保町)"
			shortName:  "Jimbocho"
			city:       "Tokyo, Japan"
			isFeatured: false
			aliases:    ["jimbocho", "i-10", "s-06", "神保町"]
			feedStops: {
				"toei-rail": ["210", "306"]
			}
		},
		{
			code:       "JPTYO-OTM"
			name:       "Otemachi (大手町)"
			shortName:  "Otemachi"
			city:       "Tokyo, Japan"
			isFeatured: true
			aliases:    ["otemachi", "i-09", "大手町"]
			feedStops: {
				"toei-rail": "209"
			}
		},
		{
			code:       "JPTYO-RPP"
			name:       "Roppongi (六本木)"
			shortName:  "Roppongi"
			city:       "Tokyo, Japan"
			isFeatured: true
			aliases:    ["roppongi", "e-23", "六本木"]
			feedStops: {
				"toei-rail": "424"
			}
		},
		{
			code:       "JPTYO-NPR"
			name:       "Nippori (日暮里)"
			shortName:  "Nippori"
			city:       "Tokyo, Japan"
			isFeatured: false
			aliases:    ["nippori", "nt-01", "日暮里"]
			feedStops: {
				"toei-rail": "501"
			}
		},
		{
			code:       "JPTYO-MGR"
			name:       "Meguro (目黒)"
			shortName:  "Meguro"
			city:       "Tokyo, Japan"
			isFeatured: false
			aliases:    ["meguro", "i-01", "目黒"]
			feedStops: {
				"toei-rail": "201"
			}
		},
		{
			code:       "JPTYO-ICH"
			name:       "Ichigaya (市ヶ谷)"
			shortName:  "Ichigaya"
			city:       "Tokyo, Japan"
			isFeatured: false
			aliases:    ["ichigaya", "s-04", "市ヶ谷"]
			feedStops: {
				"toei-rail": "304"
			}
		},
	]
	featuredTrips: [
		{origin: "JPTYO-SHJ", dest: "JPTYO-RPP"},
		{origin: "JPTYO-SHB", dest: "JPTYO-ASK"},
		{origin: "JPTYO-MGR", dest: "JPTYO-OTM"},
		{origin: "JPTYO-SHJ", dest: "JPTYO-JBC"},
	]
}
