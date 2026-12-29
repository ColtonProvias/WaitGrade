package feeds

import "waitgrade.org/waitgrade/config/schema"

feeds: [string & =~"^[a-z0-9-]+$"]: schema.#FeedConfig
