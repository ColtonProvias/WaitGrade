package regions

import "waitgrade.org/waitgrade/config/schema"

regions: [schema.#RegionId]~(R,_): schema.#RegionConfig & {region: R}
