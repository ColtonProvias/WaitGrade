package curated

curated: "tokaido-shinkansen": {
	"id":               "tokaido-shinkansen"
	"datasetName":      "Tokaido Shinkansen (Curated Benchmark)"
	"agencyName":       "JR Central / JR West / Osaka Metro"
	"websiteUrl":       "https://global.jr-central.co.jp/en/"
	"sourceKind":       "curated-estimate"
	"timetableEdition": "Synthetic piecewise approximation modeled on regular JR Central / JR West Tokaido Shinkansen service patterns"
	"sourceUrl":        "https://global.jr-central.co.jp/en/info/timetable/"
	"scopeNote":        "Includes Tokaido Shinkansen services at Tokyo and Kyoto, plus Tokaido/Sanyo Shinkansen and representative JR West & Osaka Metro lines at Shin-Osaka; excludes JR East conventional lines and Tokyo Metro."
	"disclaimer":       "Independent curated estimate for international high-speed rail benchmarking; not an official JR Central or JR West data feed."
	"coverage": {
		"includedSummary":  "Tokaido Shinkansen benchmark corridors (Tokyo–Kyoto–Shin-Osaka across Nozomi, Hikari, and Kodama tiers), plus representative JR West and Osaka Metro Midosuji lines at Shin-Osaka."
		"excludedSummary":  "JR East conventional lines, Tokyo Metro, Kyoto municipal transit, and non-benchmark Japanese networks."
		"excludesLocalBus": true
	}
	"region":           "japan"
	"stations": [
		{
			"code":      "JPTYO-TYO"
			"name":      "Tokyo Station"
			"shortName": "TOKYO"
			"city":      "Tokyo, Japan"
			"subtitle":  "Tokaido Shinkansen Terminus"
			"region":    "japan"
			"aliases": [
				"tokyo"
			]
			"isFeatured":   true
			"weekdayTrips": 175
			"sampleDates": {
				"Curated Estimate": "Approximate timetable"
			}
			"services": [
				{
					"slug": "shinkansen"
					"name": "Tokaido Shinkansen"
					"mode": "HSR"
				}
			]
			"serviceLines": [
				{
					"id":           "shinkansen__tokaido"
					"operatorSlug": "shinkansen"
					"operator":     "Tokaido Shinkansen"
					"mode":         "HSR"
					"shortName":    "Tokaido"
					"longName":     "Tokaido Shinkansen"
					"color":        "#005EA5"
					"textColor":    "#FFFFFF"
					"wdTrips":      175
					"branches": [
						{
							"directionLabel": "Kyoto · Shin-Osaka"
							"destSlugs": [
								"jpkyo-kyo",
								"jposa-sos",
							]
							"position": "after"
						}
					]
				}
			]
			"tripRefs": [
				{
					"destCode":     "JPKYO-KYO"
					"destName":     "Kyoto Station"
					"distanceKm":   476.3
					"tFastMin":     134
					"mode":         "HSR"
					"operator":     "Tokaido Shinkansen"
					"operatorSlug": "shinkansen"
					"routeLabel":   "Best route · Nozomi / Hikari / Kodama"
					"note":         "Compare combined convenience vs. Nozomi / Hikari / Kodama beneath"
				},
				{
					"destCode":     "JPOSA-SOS"
					"destName":     "Shin-Osaka"
					"distanceKm":   515.4
					"tFastMin":     150
					"mode":         "HSR"
					"operator":     "Tokaido Shinkansen"
					"operatorSlug": "shinkansen"
					"routeLabel":   "Best route · Nozomi / Hikari / Kodama"
					"note":         "Compare combined convenience vs. Nozomi / Hikari / Kodama beneath"
				},
			]
			"destinations": []
		},
		{
			"code":      "JPKYO-KYO"
			"name":      "Kyoto Station"
			"shortName": "KYOTO"
			"city":      "Kyoto, Japan"
			"subtitle":  "Tokaido Shinkansen Hub"
			"region":    "japan"
			"aliases": [
				"kyoto",
				"kyoto-station",
			]
			"isFeatured":   true
			"weekdayTrips": 175
			"sampleDates": {
				"Curated Estimate": "Approximate timetable"
			}
			"services": [
				{
					"slug": "shinkansen"
					"name": "Tokaido Shinkansen"
					"mode": "HSR"
				}
			]
			"serviceLines": [
				{
					"id":           "shinkansen__tokaido"
					"operatorSlug": "shinkansen"
					"operator":     "Tokaido Shinkansen"
					"mode":         "HSR"
					"shortName":    "Tokaido"
					"longName":     "Tokaido Shinkansen"
					"color":        "#005EA5"
					"textColor":    "#FFFFFF"
					"wdTrips":      175
					"branches": [
						{
							"directionLabel": "Tokyo"
							"destSlugs": [
								"jptyo-tyo"
							]
							"position": "before"
						},
						{
							"directionLabel": "Shin-Osaka"
							"destSlugs": [
								"jposa-sos"
							]
							"position": "after"
						},
					]
				}
			]
			"tripRefs": [
				{
					"destCode":     "JPTYO-TYO"
					"destName":     "Tokyo Station"
					"distanceKm":   476.3
					"tFastMin":     134
					"mode":         "HSR"
					"operator":     "Tokaido Shinkansen"
					"operatorSlug": "shinkansen"
					"routeLabel":   "Best route · Nozomi / Hikari / Kodama"
					"note":         "Compare combined convenience vs. Nozomi / Hikari / Kodama beneath"
				},
				{
					"destCode":     "JPOSA-SOS"
					"destName":     "Shin-Osaka"
					"distanceKm":   39.1
					"tFastMin":     14
					"mode":         "HSR"
					"operator":     "Tokaido Shinkansen"
					"operatorSlug": "shinkansen"
					"routeLabel":   "Nozomi · Hikari · Kodama"
					"note":         "14m Shinkansen shuttle across Kansai"
				},
			]
			"destinations": []
		},
		{
			"code":      "JPOSA-SOS"
			"name":      "Shin-Osaka"
			"shortName": "SHIN-OSAKA"
			"city":      "Osaka, Japan"
			"subtitle":  "Tokaido/Sanyo Shinkansen, JR & Metro Hub"
			"region":    "japan"
			"aliases": [
				"shin-osaka",
				"shin_osaka",
			]
			"isFeatured":   true
			"weekdayTrips": 320
			"sampleDates": {
				"Curated Estimate": "Approximate timetable"
			}
			"services": [
				{
					"slug": "shinkansen"
					"name": "Shinkansen"
					"mode": "HSR"
				},
				{
					"slug": "jr-west"
					"name": "JR West"
					"mode": "RAIL"
				},
				{
					"slug": "osaka-metro"
					"name": "Osaka Metro"
					"mode": "METRO"
				},
			]
			"serviceLines": [
				{
					"id":           "shinkansen__tokaido"
					"operatorSlug": "shinkansen"
					"operator":     "Tokaido Shinkansen"
					"mode":         "HSR"
					"shortName":    "Tokaido"
					"longName":     "Tokaido Shinkansen"
					"color":        "#005EA5"
					"textColor":    "#FFFFFF"
					"wdTrips":      175
					"branches": [
						{
							"directionLabel": "Kyoto · Tokyo"
							"destSlugs": [
								"jpkyo-kyo",
								"jptyo-tyo",
							]
							"position": "before"
						}
					]
				},
				{
					"id":           "jr-west__kyoto"
					"operatorSlug": "jr-west"
					"operator":     "JR West"
					"mode":         "RAIL"
					"shortName":    "JR Kyoto"
					"longName":     "JR West & Osaka Higashi"
					"color":        "#0072BC"
					"textColor":    "#FFFFFF"
					"wdTrips":      240
					"branches": [
						{
							"directionLabel": "Osaka · Kansai Airport"
							"destSlugs": [
								"osaka-station",
								"kyuhoji",
								"kansai-airport",
							]
							"position": "after"
						}
					]
				},
				{
					"id":           "osaka-metro__midosuji"
					"operatorSlug": "osaka-metro"
					"operator":     "Osaka Metro"
					"mode":         "METRO"
					"shortName":    "M"
					"longName":     "Midosuji Line"
					"color":        "#E5171F"
					"textColor":    "#FFFFFF"
					"wdTrips":      260
					"branches": [
						{
							"directionLabel": "Umeda · Namba"
							"destSlugs": [
								"umeda-namba",
							]
							"position": "after"
						}
					]
				},
			]
			"tripRefs": [
				{
					"destCode":     "JPKYO-KYO"
					"destName":     "Kyoto Station"
					"distanceKm":   39.1
					"tFastMin":     14
					"mode":         "HSR"
					"operator":     "Tokaido Shinkansen"
					"operatorSlug": "shinkansen"
					"routeLabel":   "Tokaido Shinkansen"
					"note":         "Nozomi / Hikari / Kodama tiers"
				},
				{
					"destCode":     "JPTYO-TYO"
					"destName":     "Nagoya · Tokyo"
					"distanceKm":   515.4
					"tFastMin":     150
					"mode":         "HSR"
					"operator":     "Tokaido Shinkansen"
					"operatorSlug": "shinkansen"
					"routeLabel":   "Tokaido Shinkansen"
					"note":         "Best route · Nozomi / Hikari / Kodama tiers"
				},
			]
			"destinations": [
				{
					"destSlug":     "osaka-station"
					"destName":     "Osaka Station"
					"distanceKm":   3.8
					"tFastMin":     4
					"mode":         "RAIL"
					"operator":     "JR West"
					"operatorSlug": "jr-west"
					"routeLabel":   "JR Kyoto Line (Combined)"
					"note":         "Special Rapid + Rapid + Local all stop"
					"wdDeps": {
						"startHm": [
							5,
							0,
						]
						"endHm": [
							24,
							15,
						]
						"blocks": [
							[
								420,
								6,
							],
							[
								540,
								2.5,
							],
							[
								1020,
								3.75,
							],
							[
								1200,
								3,
							],
							[
								1380,
								5,
							],
							[
								1460,
								8,
							],
						]
					}
					"wkDeps": {
						"startHm": [
							5,
							0,
						]
						"endHm": [
							24,
							15,
						]
						"blocks": [
							[
								450,
								7.5,
							],
							[
								540,
								4,
							],
							[
								1200,
								3.75,
							],
							[
								1380,
								5.5,
							],
							[
								1460,
								8,
							],
						]
					}
				},
				{
					"destSlug":     "umeda-namba"
					"destName":     "Umeda · Namba"
					"distanceKm":   7
					"tFastMin":     14
					"mode":         "METRO"
					"operator":     "Osaka Metro"
					"operatorSlug": "osaka-metro"
					"routeLabel":   "Osaka Metro Midosuji Line"
					"note":         "Subway spine · 2–4m peak / 4–4.5m base"
					"wdDeps": {
						"startHm": [
							5,
							10,
						]
						"endHm": [
							23,
							55,
						]
						"blocks": [
							[
								420,
								5.5,
							],
							[
								570,
								2.25,
							],
							[
								1020,
								3.75,
							],
							[
								1200,
								2.5,
							],
							[
								1380,
								4.5,
							],
							[
								1440,
								7,
							],
						]
					}
					"wkDeps": {
						"startHm": [
							5,
							10,
						]
						"endHm": [
							23,
							55,
						]
						"blocks": [
							[
								450,
								7.5,
							],
							[
								1260,
								4.5,
							],
							[
								1380,
								6,
							],
							[
								1440,
								8,
							],
						]
					}
				},
				{
					"destSlug":     "kyuhoji"
					"destName":     "Kyuhoji"
					"distanceKm":   20.2
					"tFastMin":     32
					"mode":         "RAIL"
					"operator":     "JR West"
					"operatorSlug": "jr-west"
					"routeLabel":   "JR Osaka Higashi Line"
					"note":         "Steady 15m daytime suburban orbital"
					"wdDeps": {
						"startHm": [
							5,
							30,
						]
						"endHm": [
							23,
							35,
						]
						"blocks": [
							[
								420,
								20,
							],
							[
								540,
								12,
							],
							[
								1020,
								15,
							],
							[
								1200,
								12,
							],
							[
								1380,
								15,
							],
							[
								1440,
								20,
							],
						]
					}
					"wkDeps": {
						"startHm": [
							5,
							30,
						]
						"endHm": [
							23,
							35,
						]
						"blocks": [
							[
								450,
								20,
							],
							[
								1260,
								15,
							],
							[
								1440,
								20,
							],
						]
					}
				},
				{
					"destSlug":     "kansai-airport"
					"destName":     "Kansai Airport (KIX)"
					"distanceKm":   57.4
					"tFastMin":     50
					"mode":         "RAIL"
					"operator":     "JR West"
					"operatorSlug": "jr-west"
					"routeLabel":   "JR Haruka Express"
					"note":         "30m clockface · ends 22:15 (late gap penalty)"
					"wdDeps": {
						"startHm": [
							5,
							45,
						]
						"endHm": [
							22,
							15,
						]
						"blocks": [
							[
								1440,
								30,
							]
						]
					}
					"wkDeps": {
						"startHm": [
							5,
							45,
						]
						"endHm": [
							22,
							15,
						]
						"blocks": [
							[
								1440,
								30,
							]
						]
					}
				},
				{
					"destSlug":     "hiroshima"
					"destName":     "Okayama · Hiroshima"
					"distanceKm":   306
					"tFastMin":     82
					"mode":         "HSR"
					"operator":     "Sanyo Shinkansen"
					"operatorSlug": "shinkansen"
					"routeLabel":   "Sanyo Shinkansen"
					"note":         "Nozomi + Mizuho + Sakura trunk"
					"wdDeps": {
						"startHm": [
							6,
							0,
						]
						"endHm": [
							22,
							0,
						]
						"blocks": [
							[
								450,
								15,
							],
							[
								570,
								10,
							],
							[
								990,
								12,
							],
							[
								1170,
								10,
							],
							[
								1320,
								15,
							],
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							0,
						]
						"endHm": [
							22,
							0,
						]
						"blocks": [
							[
								480,
								15,
							],
							[
								1170,
								12,
							],
							[
								1320,
								15,
							],
						]
					}
				},
				{
					"destSlug":     "odawara"
					"destName":     "Odawara"
					"distanceKm":   439
					"tFastMin":     135
					"mode":         "HSR"
					"operator":     "Tokaido Shinkansen"
					"operatorSlug": "shinkansen"
					"routeLabel":   "Tokaido Shinkansen"
					"note":         "Nozomi → Kodama cross-platform transfer"
					"wdDeps": {
						"startHm": [
							6,
							0,
						]
						"endHm": [
							21,
							10,
						]
						"blocks": [
							[
								480,
								30,
							],
							[
								1290,
								28,
							],
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							0,
						]
						"endHm": [
							21,
							10,
						]
						"blocks": [
							[
								480,
								30,
							],
							[
								1290,
								28,
							],
						]
					}
					"dirWdDeps": {
						"explicitMin": [
							378,
							447,
							507,
							567,
							627,
							687,
							747,
							807,
							867,
							927,
							987,
							1047,
							1107,
							1167,
							1227,
							1266,
						]
					}
				},
				{
					"destSlug":     "hakata"
					"destName":     "Hakata (Fukuoka)"
					"distanceKm":   553.7
					"tFastMin":     148
					"mode":         "HSR"
					"operator":     "Sanyo Shinkansen"
					"operatorSlug": "shinkansen"
					"routeLabel":   "Sanyo Shinkansen"
					"note":         "Nozomi + Mizuho + Sakura · ~2h 28m"
					"wdDeps": {
						"startHm": [
							6,
							0,
						]
						"endHm": [
							21,
							30,
						]
						"blocks": [
							[
								450,
								20,
							],
							[
								600,
								15,
							],
							[
								1020,
								18,
							],
							[
								1200,
								15,
							],
							[
								1300,
								20,
							],
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							0,
						]
						"endHm": [
							21,
							30,
						]
						"blocks": [
							[
								480,
								20,
							],
							[
								1170,
								18,
							],
							[
								1300,
								20,
							],
						]
					}
				},
				{
					"destSlug":     "kagoshima"
					"destName":     "Kumamoto · Kagoshima"
					"distanceKm":   672
					"tFastMin":     225
					"mode":         "HSR"
					"operator":     "Sanyo–Kyushu Shinkansen"
					"operatorSlug": "shinkansen"
					"routeLabel":   "Sanyo–Kyushu Shinkansen"
					"note":         "Through Mizuho + Sakura · ~3h 45m"
					"wdDeps": {
						"startHm": [
							6,
							0,
						]
						"endHm": [
							19,
							55,
						]
						"blocks": [
							[
								540,
								35,
							],
							[
								1080,
								40,
							],
							[
								1200,
								45,
							],
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							0,
						]
						"endHm": [
							19,
							55,
						]
						"blocks": [
							[
								540,
								35,
							],
							[
								1080,
								40,
							],
							[
								1200,
								45,
							],
						]
					}
				},
			]
		},
	]
	"trips": [
		{
			"originCode":     "JPTYO-TYO"
			"destCode":       "JPOSA-SOS"
			"distanceKm":     515.4
			"distanceSource": "curated_tokaido"
			"operators": [
				"Tokaido Shinkansen (JR Central)"
			]
			"modes": [
				"HSR"
			]
			"region": "japan"
			"dates": {
				"weekday":  "2026-12-09"
				"saturday": "2026-12-12"
				"sunday":   "2026-12-13"
			}
			"source": "Curated Timetable Estimate"
			"comparisons": [
				[
					"JPKYO-KYO",
					"JPTYO-TYO",
				],
				[
					"USNYC-NYP",
					"USPHL-PHL",
				],
				[
					"USNYC-NYP",
					"USWAS-WAS",
				],
			]
			"tiers": [
				{
					"slug":    "nozomi"
					"name":    "Nozomi"
					"tagline": "Fastest · surcharge"
					"durMin":  150
					"wdDeps": {
						"startHm": [
							6,
							0,
						]
						"endHm": [
							21,
							24,
						]
						"blocks": [
							[
								450,
								10,
							],
							[
								570,
								6,
							],
							[
								960,
								9,
							],
							[
								1170,
								6,
							],
							[
								1290,
								9,
							],
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							0,
						]
						"endHm": [
							21,
							24,
						]
						"blocks": [
							[
								480,
								10,
							],
							[
								1140,
								8,
							],
							[
								1290,
								9,
							],
						]
					}
				},
				{
					"slug":    "hikari"
					"name":    "Hikari"
					"tagline": "JR Pass · ~28m wait"
					"durMin":  175
					"wdDeps": {
						"startHm": [
							6,
							3,
						]
						"endHm": [
							21,
							23,
						]
						"blocks": [
							[
								1440,
								28,
							]
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							3,
						]
						"endHm": [
							21,
							23,
						]
						"blocks": [
							[
								1440,
								28,
							]
						]
					}
				},
				{
					"slug":    "kodama"
					"name":    "Kodama"
					"tagline": "Budget · all stops"
					"durMin":  230
					"wdDeps": {
						"startHm": [
							6,
							6,
						]
						"endHm": [
							21,
							6,
						]
						"blocks": [
							[
								1440,
								42,
							]
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							6,
						]
						"endHm": [
							21,
							6,
						]
						"blocks": [
							[
								1440,
								42,
							]
						]
					}
				},
			]
		},
		{
			"originCode":     "JPOSA-SOS"
			"destCode":       "JPTYO-TYO"
			"distanceKm":     515.4
			"distanceSource": "curated_tokaido"
			"operators": [
				"Tokaido Shinkansen (JR Central)"
			]
			"modes": [
				"HSR"
			]
			"region": "japan"
			"dates": {
				"weekday":  "2026-12-09"
				"saturday": "2026-12-12"
				"sunday":   "2026-12-13"
			}
			"source": "Curated Timetable Estimate"
			"comparisons": [
				[
					"JPKYO-KYO",
					"JPTYO-TYO",
				],
				[
					"USNYC-NYP",
					"USPHL-PHL",
				],
				[
					"USLAX-LAX",
					"USSAN-SAN",
				],
			]
			"tiers": [
				{
					"slug":    "nozomi"
					"name":    "Nozomi"
					"tagline": "Fastest · surcharge"
					"durMin":  150
					"wdDeps": {
						"startHm": [
							6,
							0,
						]
						"endHm": [
							21,
							24,
						]
						"blocks": [
							[
								450,
								10,
							],
							[
								570,
								6,
							],
							[
								960,
								9,
							],
							[
								1170,
								6,
							],
							[
								1290,
								9,
							],
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							0,
						]
						"endHm": [
							21,
							24,
						]
						"blocks": [
							[
								480,
								10,
							],
							[
								1140,
								8,
							],
							[
								1290,
								9,
							],
						]
					}
				},
				{
					"slug":    "hikari"
					"name":    "Hikari"
					"tagline": "JR Pass · ~28m wait"
					"durMin":  175
					"wdDeps": {
						"startHm": [
							6,
							3,
						]
						"endHm": [
							21,
							23,
						]
						"blocks": [
							[
								1440,
								28,
							]
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							3,
						]
						"endHm": [
							21,
							23,
						]
						"blocks": [
							[
								1440,
								28,
							]
						]
					}
				},
				{
					"slug":    "kodama"
					"name":    "Kodama"
					"tagline": "Budget · all stops"
					"durMin":  230
					"wdDeps": {
						"startHm": [
							6,
							6,
						]
						"endHm": [
							21,
							6,
						]
						"blocks": [
							[
								1440,
								42,
							]
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							6,
						]
						"endHm": [
							21,
							6,
						]
						"blocks": [
							[
								1440,
								42,
							]
						]
					}
				},
			]
		},
		{
			"originCode":     "JPKYO-KYO"
			"destCode":       "JPTYO-TYO"
			"distanceKm":     476.3
			"distanceSource": "curated_tokaido"
			"operators": [
				"Tokaido Shinkansen (JR Central)"
			]
			"modes": [
				"HSR"
			]
			"region": "japan"
			"dates": {
				"weekday":  "2026-12-09"
				"saturday": "2026-12-12"
				"sunday":   "2026-12-13"
			}
			"source": "Curated Timetable Estimate"
			"comparisons": [
				[
					"JPTYO-TYO",
					"JPOSA-SOS",
				],
				[
					"USNYC-NYP",
					"USPHL-PHL",
				],
				[
					"USNYC-NYP",
					"USWAS-WAS",
				],
			]
			"tiers": [
				{
					"slug":    "nozomi"
					"name":    "Nozomi"
					"tagline": "Fastest · surcharge"
					"durMin":  134
					"wdDeps": {
						"startHm": [
							6,
							14,
						]
						"endHm": [
							21,
							38,
						]
						"blocks": [
							[
								464,
								10,
							],
							[
								584,
								6,
							],
							[
								974,
								9,
							],
							[
								1184,
								6,
							],
							[
								1304,
								9,
							],
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							14,
						]
						"endHm": [
							21,
							38,
						]
						"blocks": [
							[
								494,
								10,
							],
							[
								1154,
								8,
							],
							[
								1304,
								9,
							],
						]
					}
				},
				{
					"slug":    "hikari"
					"name":    "Hikari"
					"tagline": "JR Pass · ~28m wait"
					"durMin":  160
					"wdDeps": {
						"startHm": [
							6,
							17,
						]
						"endHm": [
							21,
							37,
						]
						"blocks": [
							[
								1440,
								28,
							]
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							17,
						]
						"endHm": [
							21,
							37,
						]
						"blocks": [
							[
								1440,
								28,
							]
						]
					}
				},
				{
					"slug":    "kodama"
					"name":    "Kodama"
					"tagline": "Budget · all stops"
					"durMin":  217
					"wdDeps": {
						"startHm": [
							6,
							20,
						]
						"endHm": [
							21,
							20,
						]
						"blocks": [
							[
								1440,
								42,
							]
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							20,
						]
						"endHm": [
							21,
							20,
						]
						"blocks": [
							[
								1440,
								42,
							]
						]
					}
				},
			]
		},
		{
			"originCode":     "JPTYO-TYO"
			"destCode":       "JPKYO-KYO"
			"distanceKm":     476.3
			"distanceSource": "curated_tokaido"
			"operators": [
				"Tokaido Shinkansen (JR Central)"
			]
			"modes": [
				"HSR"
			]
			"region": "japan"
			"dates": {
				"weekday":  "2026-12-09"
				"saturday": "2026-12-12"
				"sunday":   "2026-12-13"
			}
			"source": "Curated Timetable Estimate"
			"comparisons": [
				[
					"JPTYO-TYO",
					"JPOSA-SOS",
				],
				[
					"USNYC-NYP",
					"USPHL-PHL",
				],
				[
					"USNYC-NYP",
					"USWAS-WAS",
				],
			]
			"tiers": [
				{
					"slug":    "nozomi"
					"name":    "Nozomi"
					"tagline": "Fastest · surcharge"
					"durMin":  134
					"wdDeps": {
						"startHm": [
							6,
							0,
						]
						"endHm": [
							21,
							24,
						]
						"blocks": [
							[
								450,
								10,
							],
							[
								570,
								6,
							],
							[
								960,
								9,
							],
							[
								1170,
								6,
							],
							[
								1290,
								9,
							],
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							0,
						]
						"endHm": [
							21,
							24,
						]
						"blocks": [
							[
								480,
								10,
							],
							[
								1140,
								8,
							],
							[
								1290,
								9,
							],
						]
					}
				},
				{
					"slug":    "hikari"
					"name":    "Hikari"
					"tagline": "JR Pass · ~28m wait"
					"durMin":  160
					"wdDeps": {
						"startHm": [
							6,
							3,
						]
						"endHm": [
							21,
							23,
						]
						"blocks": [
							[
								1440,
								28,
							]
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							3,
						]
						"endHm": [
							21,
							23,
						]
						"blocks": [
							[
								1440,
								28,
							]
						]
					}
				},
				{
					"slug":    "kodama"
					"name":    "Kodama"
					"tagline": "Budget · all stops"
					"durMin":  217
					"wdDeps": {
						"startHm": [
							6,
							6,
						]
						"endHm": [
							21,
							6,
						]
						"blocks": [
							[
								1440,
								42,
							]
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							6,
						]
						"endHm": [
							21,
							6,
						]
						"blocks": [
							[
								1440,
								42,
							]
						]
					}
				},
			]
		},
		{
			"originCode":     "JPKYO-KYO"
			"destCode":       "JPOSA-SOS"
			"distanceKm":     39.1
			"distanceSource": "curated_tokaido"
			"operators": [
				"Tokaido Shinkansen (JR Central)"
			]
			"modes": [
				"HSR"
			]
			"region": "japan"
			"dates": {
				"weekday":  "2026-12-09"
				"saturday": "2026-12-12"
				"sunday":   "2026-12-13"
			}
			"source": "Curated Timetable Estimate"
			"comparisons": [
				[
					"JPKYO-KYO",
					"JPTYO-TYO",
				],
				[
					"USSFO-MLBR",
					"USSFO-EMBR",
				],
			]
			"tiers": [
				{
					"slug":    "nozomi"
					"name":    "Nozomi"
					"tagline": "Fastest · surcharge"
					"durMin":  14
					"wdDeps": {
						"startHm": [
							6,
							20,
						]
						"endHm": [
							23,
							30,
						]
						"blocks": [
							[
								480,
								10,
							],
							[
								600,
								6,
							],
							[
								960,
								9,
							],
							[
								1170,
								6,
							],
							[
								1380,
								9,
							],
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							20,
						]
						"endHm": [
							23,
							30,
						]
						"blocks": [
							[
								480,
								10,
							],
							[
								1140,
								8,
							],
							[
								1380,
								10,
							],
						]
					}
				},
				{
					"slug":    "hikari"
					"name":    "Hikari"
					"tagline": "JR Pass · ~28m wait"
					"durMin":  14
					"wdDeps": {
						"startHm": [
							6,
							3,
						]
						"endHm": [
							22,
							45,
						]
						"blocks": [
							[
								1440,
								28,
							]
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							3,
						]
						"endHm": [
							22,
							45,
						]
						"blocks": [
							[
								1440,
								28,
							]
						]
					}
				},
				{
					"slug":    "kodama"
					"name":    "Kodama"
					"tagline": "Budget · all stops"
					"durMin":  14
					"wdDeps": {
						"startHm": [
							6,
							6,
						]
						"endHm": [
							22,
							30,
						]
						"blocks": [
							[
								1440,
								42,
							]
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							6,
						]
						"endHm": [
							22,
							30,
						]
						"blocks": [
							[
								1440,
								42,
							]
						]
					}
				},
			]
		},
		{
			"originCode":     "JPOSA-SOS"
			"destCode":       "JPKYO-KYO"
			"distanceKm":     39.1
			"distanceSource": "curated_tokaido"
			"operators": [
				"Tokaido Shinkansen (JR Central)"
			]
			"modes": [
				"HSR"
			]
			"region": "japan"
			"dates": {
				"weekday":  "2026-12-09"
				"saturday": "2026-12-12"
				"sunday":   "2026-12-13"
			}
			"source": "Curated Timetable Estimate"
			"comparisons": [
				[
					"JPKYO-KYO",
					"JPTYO-TYO",
				],
				[
					"USSFO-MLBR",
					"USSFO-EMBR",
				],
			]
			"tiers": [
				{
					"slug":    "nozomi"
					"name":    "Nozomi"
					"tagline": "Fastest · surcharge"
					"durMin":  14
					"wdDeps": {
						"startHm": [
							6,
							0,
						]
						"endHm": [
							23,
							20,
						]
						"blocks": [
							[
								480,
								10,
							],
							[
								600,
								6,
							],
							[
								960,
								9,
							],
							[
								1170,
								6,
							],
							[
								1380,
								9,
							],
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							0,
						]
						"endHm": [
							23,
							20,
						]
						"blocks": [
							[
								480,
								10,
							],
							[
								1140,
								8,
							],
							[
								1380,
								10,
							],
						]
					}
				},
				{
					"slug":    "hikari"
					"name":    "Hikari"
					"tagline": "JR Pass · ~28m wait"
					"durMin":  14
					"wdDeps": {
						"startHm": [
							6,
							3,
						]
						"endHm": [
							22,
							45,
						]
						"blocks": [
							[
								1440,
								28,
							]
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							3,
						]
						"endHm": [
							22,
							45,
						]
						"blocks": [
							[
								1440,
								28,
							]
						]
					}
				},
				{
					"slug":    "kodama"
					"name":    "Kodama"
					"tagline": "Budget · all stops"
					"durMin":  14
					"wdDeps": {
						"startHm": [
							6,
							6,
						]
						"endHm": [
							22,
							30,
						]
						"blocks": [
							[
								1440,
								42,
							]
						]
					}
					"wkDeps": {
						"startHm": [
							6,
							6,
						]
						"endHm": [
							22,
							30,
						]
						"blocks": [
							[
								1440,
								42,
							]
						]
					}
				},
			]
		},
	]
}
