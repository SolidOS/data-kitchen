# Contributing to data-kitchen

## Setup

```sh
nvm install 24 && nvm use 24
npm install          # also runs `cd pivot && npm install` (postinstall)
```

## Day-to-day scripts

```sh
npm start            # run the desktop app (Electron)
npm run start:auto   # auto-pick free ports if the defaults are taken (DK_AUTO_PORTS=1)
npm run start:alt    # explicit alternative ports: 8008 / 8013 / 8009
npm run watch        # rebuild dist/dk.bundle.js on changes (dev terminal 1)
npm test             # unit + data + roundtrip + integration
npm run test:e2e     # end-to-end (assembles the base variant, boots pivot)
npm run build        # one-off esbuild bundle
npm run serve        # static server on :8081 — NOT the app dev environment
npm run start-proxy  # standalone CORS proxy (proxy/index.cjs)
npm run dist         # electron-builder package
```

> `npm run serve` (`python3 -m http.server 8081`) is a **static** server. It does not
> mount pivot, the router or the proxy, so it is not how you develop the live app.

The real dev loop: terminal 1 `npm run watch`, terminal 2 `npm start`. After changing
`plugins/**/*.js`, rebuild and restart. `npm install` re-links the symlinks.

## Keep the two copies in sync

There are two copies of the front-end code that must stay in phase:

- inside this repository (`ui-data/`, `pages/`, `plugins/`), and
- in `~/solid/dk-pod/dk`.

## Architecture in brief

- `electron-config/config.cjs` — the single source of truth for URLs, origins and
  ports. Everything downstream (`PUBLIC_ORIGIN`, `APP_URL`, the seed WebID, the
  window's `loadURL`) derives from the ports resolved here.
- `electron-config/servers.cjs` — spawns the dk-authored servers from this repo root
  (`ensureRouter`, `ensureProxy`). "The port answers" is treated as "a dk server is
  already running" and the port is **reused**.
- `router/index.cjs` — the single-origin routing front-end. Serves engine assets
  from disk and reverse-proxies pod paths to the pivot CSS; gated by
  `electron-config/gate.cjs`.
- `proxy/index.cjs` — a loopback-only CORS fetch proxy (lets the app read cross-origin
  feed XML / RDF / images the browser would otherwise block). It no longer rewrites
  HTML; feeds are shown in a native view that loads the live page directly.
- `pivot/` — the Community Solid Server (pivot) that hosts `~/solid/dk-pod`.
- Ports: public router `:8000`, CORS proxy `:8001`, pivot CSS `:8010` (internal),
  static `:8081`.

## Ports

Port changes are made on the Settings page (written to `electron-config.jsonld`); a
change requires a restart inside the app (`dk:restart`).

---

## Troubleshooting: blank / `not found` window, port 8000 already taken

**Symptom.** The Electron window does not load; DevTools shows

```
GET http://localhost:8000/index.html
Status: 404 Not Found
Remote address: [::1]:8000
```

and the log (`~/.config/data-kitchen/dk.log`) shows `[router] already up on :8000 — reusing`.

**Cause.** A process running as **root** (or some other process) is already listening
on the default public port `:8000`. But `ensureRouter()` (`electron-config/servers.cjs`)
treats "the port answers" as "an existing dk router is running" and **reuses** it
instead of starting one. Because the foreign occupant answers `404` to everything,
`servers.cjs` never spawns the real router → the pod is never served → "not found".

**Find out who holds the port:**

```sh
sudo lsof -nP -iTCP:8000            # PID of the squatter
sudo kill <PID>                     # free it, then restart with npm start
```

This is also what produces `[seed:account] … HTTP 404` — local IDP account creation
fails because the router (and therefore the seed WebID
`PUBLIC_ORIGIN/dk-pod/profile/card#me`) does not exist.

### Three ways out

1. **Auto-detection (recommended — no prior knowledge needed).** `DK_AUTO_PORTS=1`
   makes dk pick free ports at startup when the default numbers are taken by a
   *foreign* process (a real dk router is still reused):

   ```sh
   npm run start:auto
   # equivalent: DK_AUTO_PORTS=1 npm start
   ```

2. **Explicit fixed ports** (an end-to-end validated combination):

   ```sh
   npm run start:alt
   # ≡ DK_PUBLIC_PORT=8008 DK_CSS_INTERNAL_PORT=8013 DK_PROXY_PORT=8009 npm start
   ```

3. **Free `:8000`** for the defaults (see `sudo lsof` / `sudo kill` above).

### How auto-ports works

- `electron-config/auto-ports.cjs` classifies each dk port **synchronously**, at boot,
  inside `config.cjs` (the single source of origins): `free` (dk will listen here),
  `dk` (an existing dk server → **reuse**, unchanged), `foreign` (→ shift to the first
  free port above it).
- Detection relies on an **un-gated health route** `/__/dk/health` (`dk:ok router` /
  `dk:ok proxy`) added to `router/index.cjs` and `proxy/index.cjs`. A foreign occupant
  (the root `404`) cannot forge it.
- The pivot CSS port (`:8010`, internal) and the reuse semantics are **unchanged**;
  only the dk-authored router + proxy (which carry the marker) can be shifted.
- **Collision-safe:** the ports are allocated so the router and proxy never end up
  on the **same number**. If a foreign squatter on `:8000` shifts the router to
  `:8001`, the proxy (whose default is `:8001`) is moved on to the next free
  distinct port instead of doubling up — and neither may land on the reserved CSS
  port. (This is the `[router] already up on :8001 — reusing` trap from the log.)
- **Implementation note:** the probe uses `spawnSync`, which blocks the parent event
  loop, so the probed server must run in **its own process** — that is the case in
  production (Electron main listens on none of these ports before spawning; the
  occupant is a separate OS process). Never run the probed server in the same process
  as the resolver or the probe deadlocks (see the unit-test comment in
  `test/unit/auto-ports.test.mjs`).
- Resolved ports → `PUBLIC_ORIGIN`, `APP_URL`, the seed WebID and `loadURL` all
  derive from the same numbers, so a shift stays consistent across the whole stack.

- observation

```npm warn EBADENGINE Unsupported engine {
npm warn EBADENGINE   package: '@inrupt/solid-client-authn-core@3.1.1',
npm warn EBADENGINE   required: { node: '^20.0.0 || ^22.0.0' },
npm warn EBADENGINE   current: { node: 'v24.24.0', npm: '11.21.3' }
npm warn EBADENGINE }
```

```
npm warn deprecated inflight@1.0.6: This module is not supported, and leaks memory. Do not use it. Check out lru-cache if you want a good and tested way to coalesce async requests by a key value, which is much more comprehensive and powerful.
npm warn deprecated rimraf@2.6.3: Rimraf versions prior to v4 are no longer supported
npm warn deprecated glob@7.2.3: Old versions of glob are not supported, and contain widely publicized security vulnerabilities, which have been fixed in the current version. Please update. Support for old versions may be purchased (at exorbitant rates) by contacting i@izs.me
npm warn deprecated rdf-dataset-ext@1.1.0: rdf-dataset-ext is deprecated. Switching to rdf-ext is recommended.
npm warn deprecated boolean@3.2.0: Package no longer supported. Contact Support at https://www.npmjs.com/support for more info.
npm warn deprecated node-domexception@1.0.0: Use your platform's native DOMException instead

> data-kitchen@2.4.3 postinstall
> cd pivot && npm install

npm warn EBADENGINE Unsupported engine {
npm warn EBADENGINE   package: '@inrupt/solid-client-authn-core@3.1.1',
npm warn EBADENGINE   required: { node: '^20.0.0 || ^22.0.0' },
npm warn EBADENGINE   current: { node: 'v24.24.0', npm: '11.21.3' }
npm warn EBADENGINE }
npm warn deprecated @koa/router@13.1.1: Please upgrade to v15 or higher. All reported bugs in this version are fixed in newer releases, dependencies have been updated, and security has been improved.
npm warn deprecated package.json@2.0.1: Use pkg.json instead.
npm warn deprecated sliced@1.0.1: Unsupported
npm warn deprecated sparqljs@3.7.4: Package no longer supported. Contact Support at https://www.npmjs.com/support for more info.

added 804 packages, and audited 805 packages in 5s

86 packages are looking for funding
  run `npm fund` for details

4 vulnerabilities (1 moderate, 2 high, 1 critical)

To address all issues, run:
  npm audit fix

Run `npm audit` for details.

added 594 packages, and audited 595 packages in 14s

110 packages are looking for funding
  run `npm fund` for details

14 vulnerabilities (12 moderate, 1 high, 1 critical)

To address issues that do not require attention, run:
  npm audit fix

To address all issues (including breaking changes), run:
  npm audit fix --force

Run `npm audit` for details.
npm warn install-scripts 2 packages have install scripts not yet covered by allowScripts:
npm warn install-scripts   electron-winstaller@5.4.0 (install: node ./script/select-7z-arch.js)
npm warn install-scripts   esbuild@0.28.2 (postinstall: node install.js)
npm warn install-scripts
npm warn install-scripts Run `npm install-scripts ls` to review, or `npm install-scripts approve <pkg>` to allow.
```

- launch dev

```
npm run watch      # terminal 1 : esbuild recompile dist/dk.bundle.js à chaque sauvegarde de src/
npm start          # terminal 2 : lance l'app Electron (main.cjs monte pivot + router :8000 + proxy :8001 + CSS :8010)
```

--> open electron data-kitchen with "not found"

```Request URL
http://localhost:8000/index.html
Request method
GET
Status code
404 Not Found
Remote address
[::1]:8000
Referrer policy
strict-origin-when-cross-origin
```

```> data-kitchen@2.4.3 start
> electron .

Downloading Electron binary...
[dk] v2.4.3 — logging to /home/smag/.config/data-kitchen/dk.log
[seed] 129 new, 0 updated, 0 kept (user-edited) — /home/smag/dev/data-kitchen
[seed omp] 401 new, 0 updated, 0 kept (user-edited)
[seed:pod] 34 new, 0 updated, 0 kept; owner-meta written — /home/smag/dev/data-kitchen/dk-pod
[proxy] spawn: /home/smag/dev/data-kitchen/node_modules/electron/dist/electron /home/smag/dev/data-kitchen/proxy/index.cjs
[css] spawn: /home/smag/dev/data-kitchen/node_modules/electron/dist/electron /home/smag/dev/data-kitchen/pivot/run-server.cjs /home/smag/dev/data-kitchen 8010
[proxy] Proxy listening on port 8001
[577379:1221/162949.108294:ERROR:media/gpu/vaapi/vaapi_wrapper.cc:1818] Installed VAAPI version is too old. min supported version: 1.17 installed version: 1.14
[css] 2026-12-21T15:29:49.750Z [ServerInitializer] {Primary} info: Listening to server at http://localhost:8010/
[css] pivot server listening on http://localhost:8010/ (baseUrl http://localhost:8000/) serving /home/smag/dev/data-kitchen
[router] already up on :8000 — reusing
servers ready (or reusing existing)
(electron) 'safeStorage.isEncryptionAvailable' is deprecated and will be removed. Please use 'safeStorage.isAsyncEncryptionAvailable' instead.
[seed:account] failed: account create failed (HTTP 404)
[app] loaded http://localhost:8000/index.html
[idp] local auto-mint gave up: account login failed (HTTP 404)
[577379:1221/163047.946311:ERROR:gpu/command_buffer/service/context_group.cc:140] ContextResult::kFatalFailure: WebGL1 blocklisted
[app] loaded http://localhost:8000/index.html
[577345:1221/163121.946509:ERROR:ui/gfx/x/atom_cache.cc:236] Add application/vnd.portal.filetransfer to kAtomsToCache
[577345:1221/163121.946663:ERROR:ui/gfx/x/atom_cache.cc:236] Add application/vnd.portal.files to kAtomsToCache

```

on http://localhost:8010/ : "missing or bad token"

npm run serve seems to work and show data-kitchen on http://0.0.0.0:8081/

but

```Failed to load: Error: Error: NamedNode IRI "!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01//EN" "http://www.w3.org/TR/html4/strict.dtd"" must not contain unencoded spaces. while trying to parse <http://127.0.0.1:8081/dk-pod/> as text/turtle

```

- npm test

```npm test

> data-kitchen@2.4.3 test
> node --test "test/unit/**/*.test.mjs" "test/data/**/*.test.mjs" "test/roundtrip/**/*.test.mjs" "test/integration/**/*.test.mjs"

✔ every valid plugin manifest appears in the catalog (2.649905ms)
✔ every catalog source points at an existing plugin manifest (0.550906ms)
✔ catalog lists each source exactly once (no double-listing) (0.922459ms)
✔ found folder manifests to validate (3.717983ms)
✔ plugins/news/manifest.jsonld is valid and complete (4.832923ms)
✔ plugins/podz/manifest.jsonld is valid and complete (1.538875ms)
✔ plugins/solidos/manifest.jsonld is valid and complete (0.558657ms)
✔ base: #Tabs is a ui:Menu (2.593124ms)
✔ base: #Bar is a ui:Menu (0.599026ms)
✔ base: #Chrome is a ui:Menu (0.406404ms)
✔ base: #Bar is horizontally oriented (0.566689ms)
✔ base: #Chrome carries the self-healing chrome items (0.620536ms)
✔ base: every ui:Link in the menu has a schema:url (1.562482ms)
✔ base: every ui:Component in the menu has a tag-shaped schema:url module (1.098807ms)
✔ base: the retired payload trio appears nowhere (1.007595ms)
✔ base: every schema:additionalProperty node has schema:name and schema:value (2.274091ms)
✔ ui-data/data-kitchen-main-menu.ttl conforms to the shared menu shapes (814.541877ms)
✔ ui-data/data-kitchen-hamburger-menu.ttl conforms to the shared menu shapes (383.44264ms)
✔ ui-data/data-kitchen-plugins-catalog.ttl conforms to the shared menu shapes (233.938041ms)
✔ every plugins/*.ttl doc conforms to the shared item shapes (1912.930627ms)
✔ a menu member without ui:label fails (menu-context strictness) (22.886249ms)
✔ there are flat plugin manifests to validate (4.690169ms)
✔ plugins/0data-hello.ttl: a ui:Plugin with additionalType and its kind's payload (10.101585ms)
✔ plugins/addressbook.ttl: a ui:Plugin with additionalType and its kind's payload (5.628202ms)
✔ plugins/billipod.ttl: a ui:Plugin with additionalType and its kind's payload (4.348787ms)
✔ plugins/bluesky.ttl: a ui:Plugin with additionalType and its kind's payload (5.251061ms)
✔ plugins/booklice.ttl: a ui:Plugin with additionalType and its kind's payload (4.691495ms)
✔ plugins/calendar.ttl: a ui:Plugin with additionalType and its kind's payload (6.666039ms)
✔ plugins/chat.ttl: a ui:Plugin with additionalType and its kind's payload (6.478656ms)
✔ plugins/clock.ttl: a ui:Plugin with additionalType and its kind's payload (7.759119ms)
✔ plugins/cryptpad.ttl: a ui:Plugin with additionalType and its kind's payload (2.169679ms)
✔ plugins/dokieli.ttl: a ui:Plugin with additionalType and its kind's payload (7.015733ms)
✔ plugins/duck-ai.ttl: a ui:Plugin with additionalType and its kind's payload (1.735617ms)
✔ plugins/element.ttl: a ui:Plugin with additionalType and its kind's payload (3.684808ms)
✔ plugins/filepod.ttl: a ui:Plugin with additionalType and its kind's payload (1.639097ms)
✔ plugins/geopod.ttl: a ui:Plugin with additionalType and its kind's payload (1.881585ms)
✔ plugins/healthpod.ttl: a ui:Plugin with additionalType and its kind's payload (1.554589ms)
✔ plugins/homevault.ttl: a ui:Plugin with additionalType and its kind's payload (1.556964ms)
✔ plugins/huggingface-chat.ttl: a ui:Plugin with additionalType and its kind's payload (7.874008ms)
✔ plugins/images.ttl: a ui:Plugin with additionalType and its kind's payload (2.300072ms)
✔ plugins/innerpod.ttl: a ui:Plugin with additionalType and its kind's payload (16.520456ms)
✔ plugins/jsonld-playground.ttl: a ui:Plugin with additionalType and its kind's payload (2.704521ms)
✔ plugins/keypod.ttl: a ui:Plugin with additionalType and its kind's payload (1.642379ms)
✔ plugins/konapod.ttl: a ui:Plugin with additionalType and its kind's payload (1.663471ms)
✔ plugins/lemmy.ttl: a ui:Plugin with additionalType and its kind's payload (2.113387ms)
✔ plugins/libretranslate.ttl: a ui:Plugin with additionalType and its kind's payload (1.961064ms)
✔ plugins/mastodon.ttl: a ui:Plugin with additionalType and its kind's payload (1.741763ms)
✔ plugins/mastopod.ttl: a ui:Plugin with additionalType and its kind's payload (1.749027ms)
✔ plugins/matrix-chat.ttl: a ui:Plugin with additionalType and its kind's payload (1.914829ms)
✔ plugins/media-kraken.ttl: a ui:Plugin with additionalType and its kind's payload (2.266967ms)
✔ plugins/meeting.ttl: a ui:Plugin with additionalType and its kind's payload (4.891869ms)
✔ plugins/movies.ttl: a ui:Plugin with additionalType and its kind's payload (4.323574ms)
✔ plugins/moviestar.ttl: a ui:Plugin with additionalType and its kind's payload (1.666964ms)
✔ plugins/msfatigue.ttl: a ui:Plugin with additionalType and its kind's payload (2.28743ms)
✔ plugins/music.ttl: a ui:Plugin with additionalType and its kind's payload (2.832329ms)
✔ plugins/mutual-aid.ttl: a ui:Plugin with additionalType and its kind's payload (1.462469ms)
✔ plugins/mypod-store.ttl: a ui:Plugin with additionalType and its kind's payload (1.500113ms)
✔ plugins/news.ttl: a ui:Plugin with additionalType and its kind's payload (5.837236ms)
✔ plugins/notepod.ttl: a ui:Plugin with additionalType and its kind's payload (3.62251ms)
✔ plugins/notes.ttl: a ui:Plugin with additionalType and its kind's payload (2.088104ms)
✔ plugins/odi-file-manager.ttl: a ui:Plugin with additionalType and its kind's payload (1.422031ms)
✔ plugins/openstreetmap.ttl: a ui:Plugin with additionalType and its kind's payload (1.514711ms)
✔ plugins/penny.ttl: a ui:Plugin with additionalType and its kind's payload (1.559967ms)
✔ plugins/pixelfed.ttl: a ui:Plugin with additionalType and its kind's payload (2.012258ms)
✔ plugins/pod-drive.ttl: a ui:Plugin with additionalType and its kind's payload (1.75636ms)
✔ plugins/pod-pro.ttl: a ui:Plugin with additionalType and its kind's payload (1.463726ms)
✔ plugins/pod-resume.ttl: a ui:Plugin with additionalType and its kind's payload (1.898696ms)
✔ plugins/podcal.ttl: a ui:Plugin with additionalType and its kind's payload (7.275052ms)
✔ plugins/podos-browser.ttl: a ui:Plugin with additionalType and its kind's payload (1.695598ms)
✔ plugins/portable-librechat.ttl: a ui:Plugin with additionalType and its kind's payload (3.056799ms)
✔ plugins/proton-calendar.ttl: a ui:Plugin with additionalType and its kind's payload (2.168351ms)
✔ plugins/proton-drive.ttl: a ui:Plugin with additionalType and its kind's payload (1.605015ms)
✔ plugins/proton-mail.ttl: a ui:Plugin with additionalType and its kind's payload (4.03555ms)
✔ plugins/rdf-validator.ttl: a ui:Plugin with additionalType and its kind's payload (2.906012ms)
✔ plugins/rolopod.ttl: a ui:Plugin with additionalType and its kind's payload (1.644475ms)
✔ plugins/search.ttl: a ui:Plugin with additionalType and its kind's payload (5.602012ms)
✔ plugins/searxng.ttl: a ui:Plugin with additionalType and its kind's payload (2.423062ms)
✔ plugins/securedialog.ttl: a ui:Plugin with additionalType and its kind's payload (5.546977ms)
✔ plugins/sepiasearch.ttl: a ui:Plugin with additionalType and its kind's payload (3.324429ms)
✔ plugins/shacl-playground.ttl: a ui:Plugin with additionalType and its kind's payload (2.319627ms)
✔ plugins/sign-in.ttl: a ui:Plugin with additionalType and its kind's payload (1.806156ms)
✔ plugins/solid-catalog.ttl: a ui:Plugin with additionalType and its kind's payload (1.622125ms)
✔ plugins/solid-faq.ttl: a ui:Plugin with additionalType and its kind's payload (1.945489ms)
✔ plugins/solid-file-manager.ttl: a ui:Plugin with additionalType and its kind's payload (2.097254ms)
✔ plugins/solid-forum.ttl: a ui:Plugin with additionalType and its kind's payload (2.630629ms)
✔ plugins/solid-glossary.ttl: a ui:Plugin with additionalType and its kind's payload (2.299862ms)
✔ plugins/solid-tag-explainer.ttl: a ui:Plugin with additionalType and its kind's payload (1.638888ms)
✔ plugins/solid-website.ttl: a ui:Plugin with additionalType and its kind's payload (1.724093ms)
✔ plugins/solid-world-videos.ttl: a ui:Plugin with additionalType and its kind's payload (3.005046ms)
✔ plugins/solidflix.ttl: a ui:Plugin with additionalType and its kind's payload (2.230231ms)
✔ plugins/solidfocus.ttl: a ui:Plugin with additionalType and its kind's payload (1.635326ms)
✔ plugins/solidos-browser.ttl: a ui:Plugin with additionalType and its kind's payload (2.285615ms)
✔ plugins/solidos-remote.ttl: a ui:Plugin with additionalType and its kind's payload (7.412009ms)
✔ plugins/sparql-playground.ttl: a ui:Plugin with additionalType and its kind's payload (2.31865ms)
✔ plugins/spoken-word.ttl: a ui:Plugin with additionalType and its kind's payload (2.720025ms)
✔ plugins/standard-notes.ttl: a ui:Plugin with additionalType and its kind's payload (1.699998ms)
✔ plugins/synara-ai.ttl: a ui:Plugin with additionalType and its kind's payload (1.820125ms)
✔ plugins/task-manager.ttl: a ui:Plugin with additionalType and its kind's payload (6.069178ms)
✔ plugins/tired-bike.ttl: a ui:Plugin with additionalType and its kind's payload (3.681526ms)
✔ plugins/todopod.ttl: a ui:Plugin with additionalType and its kind's payload (5.241912ms)
✔ plugins/tuta.ttl: a ui:Plugin with additionalType and its kind's payload (1.430482ms)
✔ plugins/umai.ttl: a ui:Plugin with additionalType and its kind's payload (1.260978ms)
✔ plugins/vitalstats.ttl: a ui:Plugin with additionalType and its kind's payload (1.146648ms)
✔ plugins/weather.ttl: a ui:Plugin with additionalType and its kind's payload (5.443543ms)
✔ plugins/welcome-to-my-place.ttl: a ui:Plugin with additionalType and its kind's payload (4.883489ms)
✔ plugins/workspaces.ttl: a ui:Plugin with additionalType and its kind's payload (3.561399ms)
✔ every schema:additionalProperty blank node carries schema:name and schema:value (116.83091ms)
✔ news feeds data conforms to feeds.shacl (248.682303ms)
✔ pod locations conform to pod-locations.shacl (71.786783ms)
✔ pod locations list invariants (≥1 entry, unique integer positions) (4.002095ms)
✔ sign-in issuers conform to oidc-issuers.shacl (55.337775ms)
✔ sign-in issuers list invariants (≥1 entry, unique integer positions) (1.318178ms)
✔ data-kitchen-shell.ttl conforms to ui.shacl (290.156789ms)
✔ the ☰ menu binds to the pane via ui:region shell:MenuPane (menu-side node link, no data-for) (1.963159ms)
﹣ release variants parked — set DK_VARIANTS=1 to run these contracts (0.961989ms) # SKIP
﹣ release variants parked — set DK_VARIANTS=1 to run these contracts (1.832906ms) # SKIP
✔ HTML is passed through verbatim with permissive CORS (no rewriting) (266.071161ms)
✔ proxied HTML cannot become a live document on the proxy origin (16.954309ms)
✔ a non-HTML response is not marked as an attachment (17.382154ms)
✔ SSRF: a non-allowlisted internal target is refused (403) (11.51782ms)
✔ SSRF: a private-range target is refused (403) (26.303357ms)
✔ SSRF: a non-http(s) scheme is refused (403) (19.025511ms)
✔ OPTIONS preflight is answered with CORS once past the gate (12.670545ms)
✔ missing uri parameter is a 400 (21.009832ms)
✔ the proxy is gated: no token → 401 (19.890212ms)
✔ the shell carries a nonce-based CSP and every <script> is stamped with that nonce (183.211026ms)
✔ the nonce is fresh per response (27.583751ms)
✔ a non-shell pod path is proxied verbatim with no shell CSP (14.144467ms)
✔ serves an engine file when the token is present (232.491914ms)
✔ blocks an engine file without the token (bare 401) (19.948529ms)
✔ the blessing query redirects and sets a strict cookie (8.301784ms)
✔ 404 for an engine path that does not exist (still gated-through) (15.758771ms)
✔ mashlib's pieces are served at the site top, from its dist folder (23.91354ms)
✔ mashlib's pages are not taken over at the site top (20.326299ms)
✔ a public WebID endpoint passes the gate un-authenticated (13.257348ms)
✔ index.html shell region is up to date with data-kitchen-shell.ttl (447.286273ms)
✔ the generated region keeps the anchors dk CSS + runtime depend on (6.011769ms)
✔ a ui:Link keeps its params across rdf2html → html2rdf (1254.56609ms)
✔ rdf2html → html2rdf → rdf2html round-trips the live menu unchanged (619.345727ms)
✔ no token configured → gate is off (everything passes) (2.637962ms)
✔ valid token in x-dk-token header → passes (1.449129ms)
✔ valid token in dk-token cookie → passes (0.651826ms)
✔ missing token → bare 401, no CORS (0.974072ms)
✔ wrong token → 401 (1.074503ms)
✔ blessing flow: ?dk-token=<secret> sets a strict cookie and redirects without the param (1.037977ms)
✔ bless nonce: ?dk-bless=<nonce> blesses without the durable token in the URL (2.193285ms)
✔ validBless: round-trips, rejects tamper / expiry / wrong token (1.153703ms)
✔ allowOrigins: exact origin match passes (proxy use) (1.414209ms)
✔ allowOrigins: referer under an allowed origin passes; unrelated origin is blocked (4.838162ms)
✔ public endpoints pass un-gated (OIDC + WebID docs) (0.772511ms)
✔ RP-initiated logout under /.oidc/ is gated, not public (0.610899ms)
✔ non-GET to a profile/card is still gated (0.734307ms)
✔ upgradeOk mirrors header/cookie auth for websocket upgrades (0.905488ms)
✔ scanFolder reads every TrackMeta field from a tagged file (451.614036ms)
✔ readCover returns the embedded picture (14.3542ms)
✔ pathUnderRoot: a file inside the root is allowed; the root itself is allowed (2.075673ms)
✔ pathUnderRoot: files outside, and a prefix-sharing sibling, are refused (0.845984ms)
✔ LibraryRoots.isAllowed reflects the added roots (1.05411ms)
✔ roots persist to userData and reload in a fresh instance (3.028932ms)
[proxy] host not allowed
[proxy] host not allowed
[proxy] host not allowed
[proxy] scheme not allowed
[proxy] host not allowed
[proxy] response too large
✔ OPTIONS answers 204 (60.198983ms)
✔ non-GET is refused 405 (4.107276ms)
✔ caller gate: no Origin/Referer/Sec-Fetch-Site → 403, no upstream fetch (2.905313ms)
✔ caller gate: cross-origin Origin → 403 (1.555078ms)
✔ caller gate: sec-fetch-site cross-site wins over a matching Origin (2.380948ms)
✔ caller gate: matching Origin admits (8.389783ms)
✔ caller gate: same-origin Referer admits when Origin is absent (2.18225ms)
✔ missing uri → 400 (1.063468ms)
✔ SSRF guard: http://169.254.169.254/latest/meta-data/ → 403 blocked, no upstream fetch (4.901647ms)
✔ SSRF guard: http://localhost:8000/dk-pod/ → 403 blocked, no upstream fetch (2.726242ms)
✔ SSRF guard: http://10.0.0.7/internal → 403 blocked, no upstream fetch (4.531559ms)
✔ SSRF guard: file:///etc/passwd → 403 blocked, no upstream fetch (2.193914ms)
✔ redirect hops are re-validated: bounce to a private host → 403 (2.411678ms)
✔ happy path: body, upstream content-type, nosniff, and NO CORS header (4.30758ms)
✔ proxied HTML is defused: sandbox CSP + attachment (1.911407ms)
✔ oversize declared content-length → 502 without buffering (2.903987ms)
✔ stripCatalog drops manifest-less and pod-only entries everywhere (360.843856ms)
✔ stripMainMenu drops the Home component and its catalog-ref wrapper (10.495558ms)
✔ stripSettings keeps same-origin locations, resets theme to neutral (8.640302ms)
[podz-auth] window.SolidWebComponents.AuthManager not found — ensure sol-login is loaded (via component-interop) before the pod browser mounts
✔ same-folder drop is refused — no copy, no delete (1.645732ms)
✔ target comes from the live pod path, not the stale cache (1.354704ms)
✔ per-item self-drop is skipped, others proceed (0.515775ms)
✔ copy mode: same-folder drop still refused (0.242628ms)
[release] WARNING: INSTALL.md is missing at repo root — the release-notes body needs it.
[release] STALE: tools/mac-first-open.txt missing — cannot ship the mac first-launch guide
[release] STALE: Solid_Data_Kitchen-9.9.9-mac-x64.zip stores no symlinks and release/mac is gone — rebuild it with `npx electron-builder --mac dir --x64`, then re-run
[release] STALE: no mac artifact for v9.9.9 in release/
[release] STALE: Solid_Data_Kitchen-9.9.9-mac-x64.zip stores no symlinks — its app cannot start on a Mac
✔ prep normalizes stems, prunes intermediates, writes latest.json; check passes after (323.807692ms)
✔ prep fails when the mac first-launch guide source is missing (44.886565ms)
✔ prep refuses a mac zip without symlinks when there is no .app to re-zip (49.599781ms)
✔ check fails when an artifact is missing or latest.json is for another version (92.92659ms)
✔ the notice is for the x64 mac build running translated on Apple Silicon only (1.97601ms)
✔ the shell root and index.html are the shell (2.355665ms)
✔ a pod document at the app origin is not the shell (3.92136ms)
✔ another origin is never the shell (0.591133ms)
✔ a query or hash on the shell URL still reads as the shell (0.509001ms)
✔ unparseable or missing urls are refused (0.947672ms)
✔ a call from the shell main frame passes (0.967786ms)
✔ a sub-frame is refused even when it sits at a shell URL (0.351788ms)
✔ a pod page that replaced the shell is refused (0.323014ms)
✔ an event with no sender frame is refused (0.286697ms)
✔ parseVersion handles clean, prefixed, and malformed legacy tags (3.36773ms)
✔ compareVersions is numeric per part, missing parts are zero (0.617883ms)
✔ pickAsset selects the platform artifact by naming convention (0.871056ms)
✔ pickAsset gives Apple Silicon the arm64 zip, Intel the x64 one (0.836694ms)
✔ manifestSha512 finds the checksum by file name, whichever key holds it (0.616975ms)
✔ releasesLatestUrl: owner/repo → GitHub API; http base → mock passthrough (1.044541ms)
✔ releasesLatestUrl refuses a plain-http update source off loopback (1.187226ms)
ℹ tests 203
ℹ suites 0
ℹ pass 201
ℹ fail 0
ℹ cancelled 0
ℹ skipped 2
ℹ todo 0
ℹ duration_ms 3970.783306
```

- npm run test:e2e

```
npm run test:e2e

> data-kitchen@2.4.3 test:e2e
> node test/e2e/run.mjs

• no CDP app; assembling the base variant and booting pivot (:3050)
[assemble] base: 531 files → /tmp/dk-e2e-AooWEo

──▶ /home/smag/dev/data-kitchen/test/e2e/verify-unified-shell.mjs
PASS sol-tabs renders the tab row  — Pods | Media | Health | Apps | About Solid | Dev Tools
PASS tab row matches the shipped Tabs menu  — want Pods|Media|Health|Apps|About Solid|Dev Tools got Pods|Media|Health|Apps|About Solid|Dev Tools
PASS no pod-only Home tab
PASS first tab is active at startup  — active=Pods
PASS catalog served
PASS no pod-only catalog entries (google cards, Home)
PASS tab menu lists its items  — Data Kitchen Pod Browser | SolidOS Local | SolidOS Remote | PodOS Browser | Penny
PASS pod browser present in the first tab menu
PASS pod browser menu item clicks
PASS dk-podz mounts
PASS dk-podz shows both pod panes  — sol-pods=2
PASS Music menu item clicks
PASS Music fills on its first showing  — chars=3960
PASS Images menu item clicks
PASS Images lists its libraries on its first showing  — libraries=2
PASS no failed app-internal requests
PASS no unexpected console errors

ALL PASS

=== e2e summary ===
PASS  verify-unified-shell.mjs

```

---

## Dépannage : écran « not found », port 8000 déjà occupé

**Symptôme.** La fenêtre Electron ne charge pas ; les DevTools affichent

```
GET http://localhost:8000/index.html
Status: 404 Not Found
Remote address: [::1]:8000
```

et le log (`~/.config/data-kitchen/dk.log`) montre `[router] already up on :8000 — reusing`.

**Cause.** Un process exécuté **par root** (ou autre) écoute déjà sur le port public
par défaut `:8000`. Or `ensureRouter()` (electron-config/servers.cjs) considère que
« le port répond » = « un routeur dk tourne déjà » et le **réutilise** au lieu d'en
lancer un. Comme l'occupant étranger répond `404` à tout, `servers.cjs` ne spawn
jamais le vrai routeur → le pod n'est jamais servi → « not found ».

**Vérifier** qui détient le port :

```sh
sudo lsof -nP -iTCP:8000            # PID du squatter
sudo kill <PID>                     # le libérer, puis relancer npm start
```

C'est aussi ce qui donne `[seed:account] … HTTP 404` — la création de compte IDP
local échoue car le routeur (donc le WebID `PUBLIC_ORIGIN/dk-pod/profile/card#me`)
n'existe pas.

### Trois façons de s'en sortir

1. **Auto-détection (recommandée, aucune connaissance préalable)** — `DK_AUTO_PORTS=1`
   fait choisir à dk, au démarrage, des ports libres si les numéros par défaut sont
   squattés par un processus étranger (un vrai routeur dk, lui, est réutilisé) :

   ```sh
   npm run start:auto
   # équivalent : DK_AUTO_PORTS=1 npm start
   ```

2. **Ports manuels fixes** (valeur validée de bout en bout) :

   ```sh
   npm run start:alt
   # ≡ DK_PUBLIC_PORT=8008 DK_CSS_INTERNAL_PORT=8013 DK_PROXY_PORT=8009 npm start
   ```

3. **Libérer :8000** pour les valeurs par défaut (voir `sudo lsof`/`sudo kill` ci-dessus).

### Comment ça marche (auto-ports)

- `electron-config/auto-ports.cjs` classe chaque port dk de façon **synchrone**, au boot,
  dans `config.cjs` (la source unique des origines) : `free` (dk va y écouter),
  `dk` (serveur dk déjà présent → **réutilisation** inchangée), `foreign` (→ bascule
  vers le premier port libre supérieur).
- La détection repose sur une route de santé non authentifiée `/__/dk/health`
  (`dk:ok router` / `dk:ok proxy`) ajoutée à `router/index.cjs` et `proxy/index.cjs`.
  Un occupant étranger (le root `404`) ne peut pas la forger.
- Pivot CSS (`:8010`, interne) et sémantique de réutilisation sont **inchangés** ;
  seuls router + proxy (authored par dk, porteurs du marqueur) peuvent être décalés.
- **Note implémentation** : le probe est `spawnSync` (bloque l'event loop du parent),
  donc les serveurs sondés doivent tourner dans **leur propre processus** — c'est le
  cas en prod (Electron main n'écoute aucun de ces ports avant le spawn ; l'occupant
  est un process OS distinct). Ne jamais faire tourner le serveur sonder dans le même
  process que le resolver sous peine de deadlock (cf. commentaire du test unitaire).
- Ports résolus → `PUBLIC_ORIGIN`, `APP_URL`, WebID du seed, `loadURL` : toute la
  cascade dérive des mêmes nombres, donc le basculement reste cohérent partout.

### Rappels utiles

- Les changements de port passent par la page Settings (écrits dans
  `electron-config.jsonld`) ; un changement exige un redémarrage (`dk:restart`).
- `npm run serve` (`python3 -m http.server 8081`) est un serveur **statique** — il ne
  monte ni pivot ni routeur ni proxy ; ce n'est pas l'environnement de dev de l'app.
- Boucle de dev réelle : terminal 1 `npm run watch` (recompile `dist/dk.bundle.js`),
  terminal 2 `npm start`. Après une modification de `plugins/**/*.js` : rebuild
  + redémarrage requis. `npm install` relie à nouveau les symlinks.
- Deux copies du code à garder en phase : dans le dépôt (`ui-data/`, `pages/`,
  `plugins/`) **et** dans `~/solid/dk-pod/dk`.

