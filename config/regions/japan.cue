package regions

regions: japan: {
	crosswalks: []
	stationOverrides: {
		"toei-rail": {
			"109": {
				name:       "Daimon (大門)"
				shortName:  "Daimon"
				isFeatured: true
			}
			"110": {
				name:       "Shimbashi (新橋)"
				shortName:  "Shimbashi"
				isFeatured: true
			}
			"113": {
				name:       "Nihombashi (日本橋)"
				shortName:  "Nihombashi"
				isFeatured: false
			}
			"118": {
				name:       "Asakusa (浅草)"
				shortName:  "Asakusa"
				isFeatured: true
			}
			"120": {
				name:       "Oshiage (押上)"
				shortName:  "Oshiage"
				isFeatured: true
			}
			"201": {
				name:       "Meguro (目黒)"
				shortName:  "Meguro"
				isFeatured: false
			}
			"209": {
				name:       "Otemachi (大手町)"
				shortName:  "Otemachi"
				isFeatured: true
			}
			"210": {
				name:       "Jimbocho (神保町)"
				shortName:  "Jimbocho"
				isFeatured: false
			}
			"301": {
				name:       "Shinjuku (新宿)"
				shortName:  "Shinjuku"
				isFeatured: true
			}
			"304": {
				name:       "Ichigaya (市ヶ谷)"
				shortName:  "Ichigaya"
				isFeatured: false
			}
			"424": {
				name:       "Roppongi (六本木)"
				shortName:  "Roppongi"
				isFeatured: true
			}
			"501": {
				name:       "Nippori (日暮里)"
				shortName:  "Nippori"
				isFeatured: false
			}
		}
	}
	featuredTrips: [
		{origin: {feed: "toei-rail", stop: "301"}, dest: {feed: "toei-rail", stop: "424"}},
		{origin: {feed: "toei-rail", stop: "110"}, dest: {feed: "toei-rail", stop: "118"}},
		{origin: {feed: "toei-rail", stop: "201"}, dest: {feed: "toei-rail", stop: "209"}},
		{origin: {feed: "toei-rail", stop: "301"}, dest: {feed: "toei-rail", stop: "210"}},
	]
}
