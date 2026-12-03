/**
 * web-search-searxng: registers a SearXNG-backed search provider (id: searxng)
 * with the DSH web capability seam (ctx.web), so the model web_search tool runs
 * through a self-hosted SearXNG instance. Select it with the web service config
 * searchProvider: searxng or the Web search provider settings page.
 *
 * The plugin declares no runtime schema: the row raw config is read directly,
 * so the bundle needs no dependencies and resolves from any install location.
 * Recognized config keys:
 *   baseURL     SearXNG instance base URL (required; http/https, no query/fragment).
 *   language    SearXNG language parameter, e.g. de or en-US.
 *   categories  comma-separated category filter passed to the instance.
 *   engines     comma-separated engine allowlist passed to the instance.
 *   authHeader  Authorization header value for an instance behind an auth gate.
 *   timeoutMs   wall-clock budget per request, default 15000.
 */

/** Cordis plugin name used by loader diagnostics; matches the row id. */
export const name = 'web-search-searxng'

/** The web seam this provider registers into. */
export const inject = ['web']

const DEFAULT_TIMEOUT_MS = 15000

/** Project one raw config section into validated settings.
 * @param ctx - plugin context used for diagnostics.
 * @param config - the row raw config, or undefined when the row carries none.
 * @returns settings a search uses; baseURL stays undefined when absent or unparseable. */
function resolveSettings(ctx, config) {
  const raw = config && typeof config === "object" ? config : {}
  let baseURL
  if (typeof raw.baseURL === 'string' && raw.baseURL.trim().length > 0) {
    try {
      const url = new URL(raw.baseURL.trim())
      if (url.protocol === 'http:' || url.protocol === 'https:') baseURL = url
      else ctx.logger.warn('web-search-searxng: ignoring non-HTTP baseURL ' + JSON.stringify(raw.baseURL))
    } catch (_invalid) {
      ctx.logger.warn('web-search-searxng: ignoring unparseable baseURL ' + JSON.stringify(raw.baseURL))
    }
  }
  const optional = (value) => typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
  const timeoutMs = typeof raw.timeoutMs === "number" && Number.isFinite(raw.timeoutMs) && raw.timeoutMs >= 1000
    ? Math.min(raw.timeoutMs, 120000)
    : DEFAULT_TIMEOUT_MS
  return {
    ...baseURL === undefined ? {} : { baseURL },
    language: optional(raw.language),
    categories: optional(raw.categories),
    engines: optional(raw.engines),
    authHeader: optional(raw.authHeader),
    timeoutMs,
  }
}

/** Build an Error carrying a machine-routable code like the seam WebError. */
function fail(message, code) {
  const error = new Error(message)
  error.code = code
  return error
}

/** Run one search against the instance and normalize its JSON response.
 * @param settings - validated settings from the current config section.
 * @param request - the seam search request.
 * @param signal - cancellation forwarded by the caller.
 * @returns the normalized search result. */
async function runSearch(settings, request, signal) {
  const base = settings.baseURL
  if (base === undefined) {
    throw fail('web-search-searxng: no baseURL configured; set it on the web-search-searxng plugin row', 'SEARXNG_NOT_CONFIGURED')
  }
  const baseHref = base.href.replace(/\/+$/u, '')
  const searchURL = new URL(baseHref + "/search")
  searchURL.searchParams.set('q', request.query)
  searchURL.searchParams.set('format', 'json')
  if (settings.language !== undefined) searchURL.searchParams.set('language', settings.language)
  if (settings.categories !== undefined) searchURL.searchParams.set('categories', settings.categories)
  if (settings.engines !== undefined) searchURL.searchParams.set('engines', settings.engines)
  const timeoutSignal = AbortSignal.timeout(settings.timeoutMs)
  const activeSignal = signal === undefined ? timeoutSignal : AbortSignal.any([signal, timeoutSignal])
  let response
  try {
    response = await fetch(searchURL, {
      signal: activeSignal,
      headers: {
        accept: 'application/json',
        'user-agent': 'dsh-web-search-searxng/1.0',
        ...(settings.authHeader === undefined ? {} : { authorization: settings.authHeader }),
      },
    })
  } catch (error) {
    if (signal?.aborted) throw error
    if (timeoutSignal.aborted) {
      throw fail("SearXNG at " + baseHref + " did not answer within " + String(settings.timeoutMs) + " ms", "SEARXNG_TIMEOUT")
    }
    const reason = error instanceof Error ? error.message : String(error)
    throw fail("SearXNG request to " + baseHref + " failed: " + reason, "SEARXNG_FETCH_FAILED")
  }
  if (!response.ok) {
    const hint = response.status === 403
      ? " (a 403 usually means the instance disabled the JSON format or its limiter blocked the request: add \"json\" to search.formats in settings.yml)"
      : ''
    throw fail("SearXNG at " + baseHref + " returned HTTP " + String(response.status) + hint, "SEARXNG_HTTP_" + String(response.status))
  }
  let data
  try {
    data = await response.json()
  } catch (_unparseable) {
    throw fail("SearXNG at " + baseHref + " returned a non-JSON response; enable the \"json\" format (search.formats: [html, json] in settings.yml)", "SEARXNG_BAD_JSON")
  }
  const sources = []
  for (const item of Array.isArray(data?.results) ? data.results : []) {
    if (typeof item?.url !== 'string' || item.url.length === 0) continue
    const published = item.published_date ?? item.publishedDate ?? item.pubdate
    sources.push({
      url: item.url,
      ...(typeof item.title === 'string' && item.title.length > 0 ? { title: item.title } : {}),
      ...(typeof item.content === 'string' && item.content.length > 0 ? { snippet: item.content } : {}),
      ...(typeof published === 'string' && published.length > 0 ? { publishedAt: published } : {}),
    })
  }
  const answers = (Array.isArray(data?.answers) ? data.answers : []).filter(a => typeof a === 'string' && a.length > 0)
  return {
    ...(answers.length > 0 ? { content: answers.join('\n') } : {}),
    sources,
    truncated: false,
  }
}

/** Register the SearXNG search provider with ctx.web.
 * @param ctx - plugin context supplying the web seam.
 * @param config - the row raw config section. */
export function apply(ctx, config) {
  const settings = resolveSettings(ctx, config)
  if (settings.baseURL === undefined) {
    ctx.logger.warn('web-search-searxng: no valid baseURL configured; web_search reports this provider as unavailable until the plugin row config sets one.')
  }
  ctx.web.registerSearchProvider({
    id: 'searxng',
    title: 'SearXNG',
    description: {
      en: "Free, keyless search through your self-hosted SearXNG metasearch instance. Quality and rate limits follow the instance and its engines; the instance must enable the JSON response format.",
      de: "Kostenlose Suche ohne Schlüssel über Ihre selbst gehostete SearXNG-Metasuchmaschine. Qualität und Rate Limits hängen von der Instanz ab; das JSON-Format muss aktiviert sein.",
    },
    available: () => settings.baseURL !== undefined,
    search: (request, signal) => runSearch(settings, request, signal),
  })
}
