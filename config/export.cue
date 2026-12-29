package config

import (
	"list"
	"waitgrade.org/waitgrade/config/schema"
)

let _targetDate = targetDate
let _regionMeta = regionMeta
let _cityLocodeMap = cityLocodeMap
let _countryFallbackCities = countryFallbackCities

_feedList: list.Sort([for _, f in allFeeds {f}], {
	x:    schema.#FeedConfig
	y:    schema.#FeedConfig
	less: x.id < y.id
})

_regionList: list.Sort([for _, r in allRegions {r}], {
	x:    schema.#RegionConfig
	y:    schema.#RegionConfig
	less: x.region < y.region
})

_curatedKeys: list.SortStrings([for k, _ in allCurated {k}])

_curatedList: [for k in _curatedKeys {allCurated[k]}]

_transfers: allTransfers

exportedConfig: {
	targetDate:            _targetDate
	regionMeta:            _regionMeta
	cityLocodeMap:         _cityLocodeMap
	countryFallbackCities: _countryFallbackCities
	feeds:                 _feedList
	regions:               _regionList
	curated:               _curatedList
	transfers:             _transfers
}
