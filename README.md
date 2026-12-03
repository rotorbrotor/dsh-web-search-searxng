# @local/dsh-web-search-searxng

DSH bundle: registers a SearXNG-backed search provider (`id: searxng`) with the web
capability seam (`ctx.web`), so the model `web_search` tool runs through your
self-hosted [SearXNG](https://docs.searxng.org/) instance instead of a paid API.

## Requirements

- The instance must enable the JSON response format: under `search:` in
  `settings.yml` set `formats: [html, json]`, then restart the instance.
- Select the provider: set `searchProvider: searxng` on the `web` service row, or
  pick **SearXNG** on the Settings **Web search provider** page.

## Plugin config (`web-search-searxng` row)

| Key | Default | Meaning |
|---|---|---|
| `baseURL` | (required) | Instance base URL, http/https, no query or fragment. |
| `language` | (instance default) | SearXNG `language` parameter, e.g. `de`, `en-US`. |
| `categories` | (none) | Comma-separated category filter, e.g. `general,it`. |
| `engines` | (none) | Comma-separated engine allowlist. |
| `authHeader` | (none) | `Authorization` header for an instance behind an auth gate. |
| `timeoutMs` | `15000` | Wall-clock budget per request (1000–120000). |

Example profile `cordis.patch.yml` rows:

```yaml
- id: web-search-searxng
  config:
    baseURL: https://searxng.example.com
    language: de

- id: web
  config:
    searchProvider: searxng
    fetchProvider: http
```

## Troubleshooting

- HTTP 403: the JSON format is disabled or the limiter blocked the request — add
  `json` to `search.formats` and relax `server.limiter` or whitelist as needed.
- `non-JSON response`: same cause as 403; the instance served an HTML page.
- `WEB_PROVIDER_CONFIGURED_MISSING`: the bundle is not installed or its row is
  disabled while `searchProvider: searxng` is pinned.
