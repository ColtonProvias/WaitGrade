package feeds

import "waitgrade.org/waitgrade/config/schema"

feeds: [string]~(ID,_): schema.#FeedConfig & {id: ID}
