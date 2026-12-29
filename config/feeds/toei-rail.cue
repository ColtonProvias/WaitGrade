package feeds

feeds: "toei-rail": {
	id:                    "toei-rail"
	agency:                "toei-rail"
	file:                  "toei-rail.zip"
	url:                   "https://api-public.odpt.org/api/v4/files/Toei/data/Toei-Train-GTFS.zip"
	name:                  "Toei Subway & Rail"
	mode:                  "METRO"
	region:                "japan"
	defaultCity:           "Tokyo, Japan"
	defaultLocode:         "JPTYO"
	tzOffsetMin:           540
	codePrefix:            "TO"
	railOnly:              true
	autoIndexRail:         true
	defaultAllowTransfers: true
	transferClass:         "open-turn-up-and-go"
	stopMerges: [
		{
			target:  "301"
			aliases: ["428"]
			name:    "Shinjuku (新宿)"
		},
		{
			target:  "109"
			aliases: ["421"]
			name:    "Daimon (大門)"
		},
		{
			target:  "210"
			aliases: ["306"]
			name:    "Jimbocho (神保町)"
		},
	]
	branding: {
		keyMode: "routeId"
		rules: [
			{
				match: routeIds: ["1"]
				shortName: "A"
				longName:  "Asakusa Line (浅草線)"
				color:     "#FF535F"
				textColor: "#FFFFFF"
			},
			{
				match: routeIds: ["2"]
				shortName: "I"
				longName:  "Mita Line (三田線)"
				color:     "#0067B0"
				textColor: "#FFFFFF"
			},
			{
				match: routeIds: ["3"]
				shortName: "S"
				longName:  "Shinjuku Line (新宿線)"
				color:     "#9FB01C"
				textColor: "#1F2937"
			},
			{
				match: routeIds: ["4"]
				shortName: "E"
				longName:  "Oedo Line (大江戸線)"
				color:     "#CF3366"
				textColor: "#FFFFFF"
			},
			{
				match: routeIds: ["5"]
				shortName: "NT"
				longName:  "Nippori-Toneri Liner (日暮里・舎人ライナー)"
				color:     "#D81E7C"
				textColor: "#FFFFFF"
			},
			{
				match: routeIds: ["6"]
				shortName: "SA"
				longName:  "Tokyo Sakura Tram (東京さくらトラム)"
				color:     "#EC6D71"
				textColor: "#FFFFFF"
			},
		]
	}
	websiteUrl:  "https://www.kotsu.metro.tokyo.jp/eng/"
	termsUrl:    "https://creativecommons.org/licenses/by/4.0/"
	licenseName: "Creative Commons Attribution 4.0 (CC BY 4.0)"
	license: {
		name: "Creative Commons Attribution 4.0 International (CC BY 4.0)"
		url:  "https://creativecommons.org/licenses/by/4.0/"
		spdx: "CC-BY-4.0"
	}
	attribution:        "Data provided by Tokyo Metropolitan Bureau of Transportation (Toei) via ODPT Public Open Data (CC BY 4.0)."
	attributionText:    "The source of this data is the Tokyo Metropolitan Bureau of Transportation (Toei Transportation) via the Public Transportation Open Data Center (ODPT), licensed under CC BY 4.0."
	requiredDisclaimer: "WaitGrade is an independent project and is not affiliated with or endorsed by Tokyo Metropolitan Bureau of Transportation (Toei) or ODPT. Schedule data is provided 'as is' without warranty."
	hostProvider:       "ODPT (Public Transportation Open Data Center)"
	feedKind:           "gtfs-static-regular"
	coverage: {
		includedSummary:  "All four Toei Subway lines (Asakusa, Mita, Shinjuku, Oedo), the Nippori-Toneri Liner, and the Tokyo Sakura Tram (Toden Arakawa Line)."
		excludedSummary:  "Toei local buses, Tokyo Metro, JR East, and private commuter railways."
		excludesLocalBus: true
	}
}
