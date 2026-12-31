# Geodashing V2 - Project Context

## Overview

Geodashing V2 is a reimplementation of the classic GeoDashing game originally
created by Scout. The application allows users to participate in global
geographic games where they are tasked with reaching randomly generated
"dashpoints" across the world.

## Architectural Decisions

- **Core Stack**:
  - **Frontend**: Vanilla JS (ES6+), Semantic HTML5, Vanilla CSS3. **No Heavy
    Frameworks** (React/Vue/etc. are strictly prohibited). Logic is decoupled
    into separate files (`analytics.js`, `api.js`, `visibility-manager.js`,
    `draft-storage.js`, `controllers.js`, `app.js`, `map.js`). Node.js **26** is
    pinned via `.nvmrc` (shared with CI via `node-version-file`) for local
    tooling, linting, and E2E testing.
  - **Backend**: Primary API layer written in **PHP 8.5** (`public/api`)
    supplemented with **Python 3.15** (pinned via `.python-version`) for
    server-side scripts / game generation algorithms (`generate_game.py`). `uv`
    (Astral) is mandated to provision and manage the Python 3.15 runtime,
    `pyproject.toml` dependencies, and execution via `uv run`.
  - **Database**: **MySQL 8.4.8** using native drivers (PDO for PHP,
    `mysql-connector-python` for Python). **No ORM is used**. All queries are
    securely handled via explicit parameterized statements.
  - **Media Storage**: Google Cloud Storage buckets handle user-uploaded photos
    directly via PHP APIs.
  - **AI Summaries**: Google GenAI Interactions API via `google-genai`,
    defaulting to `gemini-4-hydrogen` (`high` thinking level) for generation and
    `gemini-4-carbon` for evaluation.
  - **Spatial Datasets**: OpenStreetMap-derived GeoPackages
    (`data/world_osm_water.gpkg` and `data/world_drivable_roads.gpkg`) compiled
    via Cloud Batch Spot VMs with strict 6-month freshness gates.
  - **Infrastructure as Code**: Terraform (`terraform/`) managing GCP storage
    buckets, IAM bindings, Artifact Registry, and Google API keys.
- **Security Posture**:
  - Centralized session handling (`session.php`) enforces `SameSite=Strict`
    rules and oversees a global CSRF token architecture.
  - Strict input validation against Stored XSS via `escapeHTML` for dynamic DOM
    additions, and robust email verification workflows to prevent header
    injection.
  - Account integrity ensures login requirements for point-logging and log
    modification.
- **UI/UX Directives**:
  - Implementation requires rich aesthetics prioritizing strong responsiveness
    and mobile-first logic. Includes native mobile photo uploads, responsive
    layouts, GPS syncing, Google Maps `AdvancedMarkerElement`, and marker
    clustering.
- **Testing Constraints**:
  - PHPUnit test files must exclusively live in `backend/tests/` and mirror the
    structure of the classes they test, rather than in the project root.
  - Playwright E2E tests are used for automated layout testing and verify the UI
    constraints across devices without hanging.
  - Lighthouse tests are integrated to enforce SEO, accessibility, and
    performance best practices.
  - Code verification checkers (linters, type checkers, and unit tests) are
    unified using the **`pre-commit`** framework, split into `pre-commit` (fast
    formatters and syntax checks) and `pre-push` (deep static analyzers and unit
    test suites) stages. Local git hooks are registered with
    `uv run pre-commit install --hook-type pre-commit --hook-type pre-push`. E2E
    Playwright tests run separately in CI due to heavy infrastructure
    requirements.

## Detailed Milestones & Implementation History

### 1. Engine & Data Generation

- Established the base database schemas (`schema.sql`), enforcing strict
  procedural queries over ORMs.
- Implemented Python routines using `geopandas` and `shapely` to randomize and
  insert dashpoints geographically, accounting for explicit exclusions like
  major lakes.
- Format of dashpoint IDs successfully transitioned from numeric to alphanumeric
  to match classical standards.
- Added periodic progress indicators with explicit stream flushing
  (`flush=True`) to road-proximity dashpoint placement across Pass 1 and Pass 2
  in `backend/scripts/prepare_roads.py` and `backend/scripts/generate_game.py`.

### 2. Core API Layer & Authentication

- Built PHP endpoints for authentication, securely logging users in, mandating
  secure email verifications, and facilitating password resets.
- Added comprehensive reporting features including the ability for users to
  append logs up to 10k characters. Enabled capabilities for users to
  dynamically edit their own prior log entries.
- Implemented automated HTML email notifications that dispatch dashpoint log
  details (including inline photos and real-time scoring updates) to a
  configured mailing list immediately after a successful dashpoint claim.
- Developed RESTful search and export endpoints for dashpoints.

### 3. Media Capabilities

- Integrated `google/cloud-storage` strictly on the PHP layer. Developed bucket
  management to securely funnel user photo uploads from live capture or mobile
  galleries.
- Baked in EXIF functionality to automatically parse location coordinates from
  uploaded photos, utilizing local and server capabilities to validate report
  distances dynamically.

### 4. Interactive Mapping & Frontend

- Built out the core web UI using Vanilla JS leveraging standard Google Maps
  APIs. Upgraded legacy map features dynamically to Modern
  `AdvancedMarkerElement` standards.
- Implemented core exploratory features: marker clustering at high zoom levels,
  geographic centering controls, dynamic color styling for visited dashpoints,
  and interactive layer toggling.
- Iterated heavily for mobile user experiences, trimming redundancies like extra
  form buttons, and perfecting GPS coordinate syncing.

### 5. Historical Data & User Profiles

- Implemented immutability controls ensuring logs and scoring for completed
  games are strictly locked on the backend utilizing native SQL JOIN checks.
- Constructed a global UI paradigm mapping past games to global states allowing
  the user to context-switch effortlessly between historical snapshots over the
  entire frontend (Map, Leaderboard).
- Constructed dynamic `#profile` single page architecture, aggregating total
  lifetime points, dashpoints accessed, and a complete ledger of previous
  historical games.

### 6. Backend Modernization & Rule Compliance

- Migrated all monolithic PHP API scripts into dedicated PSR-4 namespaced
  Service classes.
- Enabled native Composer autoloading mapped to the `backend/` directory,
  establishing structured unit testing capabilities.
- Enforced strict PSR-12 formatting across the entire backend verified via
  `phpcs`.
- Integrated `declare(strict_types=1);` into every PHP file to strictly enforce
  type safety.
- Added comprehensive PHPDoc documentation across all Service layers and
  stripped dramatic/unprofessional tones from logging, strictly complying with
  new engineering standards.

### 7. E2E Testing Synchronization & Infrastructure

- Modernized and unified the Geodashing Playwright E2E test suite to ensure
  architectural consistency between the local development environment and the
  GitHub Actions CI pipeline.
- Established a hermetic testing environment by isolating E2E execution
  exclusively to a dedicated `geodashing_test` database, completely preventing
  accidental pollution of the live development schema.
- Built a unified database bootstrapping script (`e2e/setup-test-db.sh`) which
  is directly consumed by the CI workflow and automatically evaluated by a
  Playwright global setup hook (`e2e/global-setup.js`) locally.
- Implemented secure environment interception within `backend/Database.php`
  routing securely to test credentials dynamically via `APP_ENV=testing` without
  altering any configuration states, supporting environment-level `DB_PORT`
  overrides to avoid conflicts with host-level development database ports.
- Integrated `fsouza/fake-gcs-server` functionally bypassing all real-world
  Google Cloud Storage APIs ensuring hermetic E2E tests for photo uploads.

### 8. Geographical Contextualization

- Implemented `GeoContextService.php` to dynamically calculate and append
  geographic context to Dashpoint report emails (e.g., "50 miles northwest of
  Portland, Maine, United States").
- Integrated the Google Maps Reverse Geocoding API to resolve the immediate
  State/Province and Country of Dashpoints.
- Created `seed_major_cities.py` to ingest the GeoNames `cities15000.txt`
  dataset into a new local `major_cities` spatial table, facilitating highly
  efficient `ST_Distance_Sphere` lookups for the nearest major population
  centers.

### 9. Gmail API Migration

- Replaced the native PHP `mail()` engine with the official Gmail REST API
  (`google/apiclient`) to guarantee high deliverability, particularly to Gmail
  users, bypassing spam filters.
- Implemented `symfony/mime` for structured compilation of complex multipart
  email payloads, strictly enforcing automatic plain-text fallbacks alongside
  HTML payloads.
- Migrated all outbound system emails (Verifications, Password Resets, Dashpoint
  Reports) to originate uniformly from `tracker@geodashing.org` via Google
  Workspace Domain-Wide Delegation.

### 10. Dashpoint Preview & Game Lifecycle Management

- Implemented the capability to generate non-active "Preview" games using the
  `--preview` flag in `generate_game.py`, allowing the community to view
  upcoming dashpoints without prematurely exposing them to log submissions.
- Built a localized Python administrative utility (`game_utils.py`) to
  systematically view chronological game sequences and seamlessly execute
  monthly rollovers via transactional SQL commands.
- Configured the frontend UI to parse dynamic game states securely, identifying
  `[PREVIEW]` and `[COMPLETED]` chronological states using native JavaScript
  Date comparisons, ensuring robust client-side display logic independent of
  backend integer IDs.

### 11. AI Game Summaries & Reporting

- Migrated to the modern `google-genai` Python SDK to automatically synthesize
  monthly game summaries.
- Upgraded the summary generation engine from GCP Vertex AI to the Google AI
  Studio (Gemini Developer API) platform to simplify developer setups and
  facilitate seamless local testing.
- Upgraded the default AI summary model to the next-generation series
  (**`gemini-3.6-flash`** or **`gemini-3.1-pro-preview`**), fully parameterized
  alongside `GEMINI_API_KEY` under the new `[gemini]` section of `config.ini`
  (with a complete template supplied in `config.ini.example`).
- Streamlined image input processing by bypassing Vertex-specific GCS `gs://`
  URIs and instead downloading photos via standard HTTPS URLs to feed raw image
  bytes inline via `types.Part.from_bytes()`, ensuring absolute environment
  portability.
- The summary engine processes historical logs and selectively curates the best
  user-submitted photos (rendering them via optimized precomputed thumbnails) to
  build comprehensive HTML recaps.
- Implemented data serialization to save inputs and outputs from the GenAI
  workflows to facilitate future model fine-tuning and few-shot example
  generation.

### 12. UI, SEO & Performance Optimizations

- Integrated automated Lighthouse testing to rigorously enforce strict
  accessibility, performance, and SEO standards.
- Addressed indexability of deep-linked SPA routes (like `#dashpoint` and
  `#help`) by dynamically injecting self-referencing canonical links into the
  document header.
- Modernized mobile upload capabilities by integrating a native device library
  selector and restricting uploads to a hard 10-photo limit. Added a custom
  Material Design "My Location" control for rapid GPS syncing.
- Enhanced map UX by automatically refreshing marker layers upon successful log
  submission, removing the need for manual panning.
- Optimized DOM performance by minimizing repaints during historical game list
  generation.

### 13. Export Contextualization & Data Portability

- Constrained the data export engine to strictly respect the historical game
  context active in the frontend.
- Updated dynamic export filenames and search queries to lock tightly to the
  parsed game ID.
- Bolstered with extensive E2E validation to ensure exported datasets
  consistently reflect the user's expected context.

### 14. Advanced Security & Session Integrity

- Enhanced PHP session management to gracefully bypass Ubuntu's default
  aggressive GC mechanisms, instead relying on strict 30-day sliding activity
  windows for cookie expiration.
- Addressed multiple Unicode encoding edge-cases in the native MySQL connector
  to safely process varied international characters in dashpoint logs.

### 15. KML Data Portability & GIS Compatibility

- Integrated standard KML (Keyhole Markup Language) 2.2 export support inside
  `ExportService.php` to enable visual mapping layers on modern applications
  like Google Earth, Google My Maps, QGIS, and physical GPS handheld devices.
- Crafted clean standard KML `<Placemark>` nodes mapping geographic coordinates
  using standard `longitude,latitude,altitude` ordering clamped directly to the
  terrain surface.
- Formatted placemark descriptions using standard HTML within
  `<![CDATA[ ... ]]>` blocks to ensure out-of-the-box clickability in Google
  Earth Pro, Google My Maps, and Google Earth Web's Local KML data layers,
  accounting for a known Google Earth Web Projects platform limitation where
  imported HTML is loaded as plain text in their rich text editor until toggled
  manually.
- Decoupled KML download endpoints inside the single page application
  controller, supporting dynamic game active contexts.

### 16. UI Navigation & Dynamic Player Profile Redesign

- Evaluated and streamlined the frontend single page application menu structure,
  removing the redundant `MAP` link in favor of making the `GEODASHING.v2` brand
  logo a direct navigation anchor targeting `#home`.
- Replaced the cluttered, flat desktop buttons (`PROFILE` and
  `LOGOUT [username]`) with a dynamic, glassmorphic dropdown trigger
  (`👤 [username] ▾`) that reveals integrated "View Profile" and "Logout"
  actions in a clean overlay.
- Grouped player management actions cleanly within a distinct, stylized panel
  inside the mobile navigation drawer to preserve responsive layouts across all
  mobile screen sizes.
- Decoupled all styles into `public/css/index.css` to prevent inline style
  usage, keeping frontend JS logic focused purely on DOM structure.
- Verified that all 81 Playwright E2E tests, 52 PHPUnit tests, and 14 Python
  pytest suites pass successfully under verified, local OS dependencies.

### 17. Game Summaries & Administrative CLI Validator

- Extended the core MySQL database schema (`schema.sql` and E2E databases) with
  a `summary` column of type `MEDIUMTEXT` inside the `games` table.
- Added comprehensive HTML fragment validation inside `game_utils.py` using
  Python's built-in `html.parser.HTMLParser`. The CLI tool strictly whitelists
  structural/semantic tags (`<h2>`–`<h6>`, `<p>`, `<strong>`, `<a>`, `<img>`,
  etc.), validates balanced tags via stack tracking, and actively blocks layout
  wrappers (`<html>`, `<body>`) and script elements (`<script>`) to prevent
  Stored XSS or style bleeding.
- Integrated a new namespaced PHP service class `SummaryService.php` and public
  JSON controller (`public/api/summary.php`) to retrieve game summaries securely
  on-demand.
- Registered dynamic summary URLs (`/?summary=ID`) inside `SitemapService.php`
  to guarantee dynamic search engine crawlability and sitemap parity.
- Implemented deep-link routing fallbacks in `public/js/app.js` to client-side
  convert query parameters to hash routes and automatically highlight context
  games.
- Built a glassmorphic floating modal popup overlay and responsive trigger
  button inside the `#leaderboard` view of `public/js/controllers.js` and
  `public/templates/leaderboard.html` cleanly styled within
  `public/css/index.css`.
- Developed extensive unit test coverage in `backend/tests/test_game_utils.py`
  and `backend/tests/SummaryServiceTest.php` achieving 100% test success and a
  perfect 10.00/10 pylint quality rating.
- Aligned `data/summary_system_instructions.txt` system instructions to generate
  clean HTML fragments matching the whitelist expected by `game_utils.py` and
  conform to single-page SEO accessibility standards (nesting subheadings
  starting at `<h2>`/`<h3>` tags). Mandated absolute URLs (using
  `https://www.geodashing.org/` prefix) for all player profile and dashpoint
  hyperlinks to ensure email view compatibility.

### 18. Site-Wide Accessibility & Visual Contrast Verification

- Established an automated, site-wide E2E accessibility and visual contrast
  verification framework using Playwright to protect against visual regressions
  and contrast deficiencies.
- Modified the MySQL E2E test database seeding (`e2e/setup-test-db.sh`) to
  populate Game 1 (Historical) with a rich HTML summary containing hyperlinks to
  test the "📖 READ GAME SUMMARY" modal overlay.
- Added global high-contrast styling in `public/css/index.css` for standard
  anchors (`a`) and visited anchors (`a:visited`) using `var(--accent-amber)` to
  protect against browser-default low-contrast purples/blues on dark
  glassmorphic overlays.
- Created `e2e/accessibility.spec.js` providing extensive E2E accessibility
  checking across all 9 SPA views and overlays (under both authenticated and
  unauthenticated states). The suite programmatically validates heading
  hierarchies, descriptive text or `aria-label`/`aria-labelledby` on all
  buttons, alternative text (`alt` attribute) on all images, and
  explicit/implicit/sibling/ancestor label associations on all input elements.
  It also queries the browser's CSSOM stylesheets to guarantee both
  `.summary-rich-content a:visited` and global `a:visited` CSS rules resolve to
  the amber contrast accent.
- Verified that all 27 new Playwright E2E accessibility tests, all existing 55
  PHPUnit backend tests, all 24 Python unit tests, and the ESLint / Pylint
  suites pass flawlessly with 0 issues and a perfect 10.00/10 code quality
  rating.

### 19. Mobile UI Overlay Close Behavior & Backdrop Dimming

- Implemented tap-outside closing behavior for mobile overlays (mobile
  navigation drawer and route-based `.template-view` bottom sheets), bringing
  Geodashing V2 into compliance with modern mobile UX standards.
- Designed full-screen fixed glassmorphic dimming scrim backdrops
  (`#mobile-nav-backdrop` and `.overlay-active` inside `#app-content`) featuring
  a subtle `backdrop-filter: blur(4px)` and smooth transition effects to isolate
  the focused overlay while visually obscuring the Google Map underneath.
- Strictly scoped the responsive dimming and tap-outside close triggers to
  mobile screen sizes (`max-width: 768px`) using precise CSS media queries and
  client-side viewport check logic, preserving the interactive desktop
  sidebar/map viewport split layout.
- Added comprehensive E2E interaction coverage inside `e2e/interaction.spec.js`
  programmatically validating mobile close actions using offset click triggers
  to avoid narrow layout element overlap.

### 20. Comprehensive Administrative Documentation

- Created the game administrator's CLI utilities guide in `docs/admin_guide.md`
  and the standalone `docs/game_rollover.md` operations guide.
- Documented system setup, prerequisites, configurations (`backend/config.ini`),
  and details of key administrative scripts (`generate_game.py`,
  `game_utils.py`, `generate_summary.py`, `seed_major_cities.py`,
  `catchup_emails.php`) in the administrative utilities guide.
- Formulated the exact chronological step-by-step rollover procedure (compiling
  the completed month's AI summary, promoting the current month's preview game
  to active, and seeding the next month's preview game) as a separate
  operational playbook (`docs/game_rollover.md`) for safe production
  environments.

### 21. End-of-Month Summary Emailing

- Added `--email-summary` functionality to the `game_utils.py` administrative
  utility script to dispatch the completed month's HTML summary directly to the
  player mailing list.
- Implemented secure Google Service Account authentication with Domain-Wide
  Delegation impersonation of `tracker@geodashing.org` via the official Gmail
  REST API, matching the security mechanism of the backend PHP visitation
  emails.
- Extracted and formatted both a rich HTML message and a clean, tag-stripped
  plain-text fallback, setting the custom subject line to
  `Geodashing Game <game_id> (<Month> <Year>) Results` using the game's
  chronological database metadata.
- Implemented an `APP_ENV=testing` environment variable bypass to suppress
  physical API transmission during automated test executions.
- Modularized the Python implementation to prevent linter variable complexity,
  achieving a perfect 10.00/10 Pylint rating on both scripts (`game_utils.py`)
  and test suites (`test_game_utils.py`).
- Integrated the new email execution step into the system operations
  documentation (`docs/admin_guide.md` and `docs/game_rollover.md`) and updated
  the Rollover Process Map diagram.

### 22. Python Virtual Environment Directory Migration

- Migrated the Python virtual environment folder standard from `venv` to `.venv`
  across all system setups and operations documentation.
- Updated all occurrences of virtual environment creation and activation
  commands in `docs/admin_guide.md` and `docs/game_rollover.md` to consistently
  reference `.venv`.

### 23. POST Upload Size Limit & Graceful File Validation

- Added server-side detection for POST size limit exceeded inside
  `backend/session.php`. When a user attempts to upload payloads exceeding the
  server's `post_max_size` limit, the API now returns a structured
  `413 Payload Too Large` JSON response with a helpful descriptive message
  rather than failing on validation checks.
- Developed the `getPostMaxSizeInBytes()` helper in `backend/session.php` to
  parse standard shorthand PHP configuration formats (like `25M` or `100M`) into
  absolute byte limits.
- Exposed these limits dynamically to the frontend by adding `post_max_size` and
  `post_max_size_bytes` payloads to the auth session endpoint
  (`public/api/auth.php`).
- Implemented robust client-side validation in `public/js/controllers.js` and
  `public/js/app.js` that dynamically reads the server's limits from global
  state. Both the "Log a Visit" (`#report`) and "Edit Log" (`#edit`) controllers
  now warn users and restrict uploads relative to the active server
  configurations dynamically.
- Fixed potential empty-block linting errors in catch statements to satisfy
  ESLint checks.
- Verified that all PHPUnit tests, ESLint checks, and the E2E suites pass
  successfully.

### 24. Placeholder Log Email Suppression Option

- Added a mobile-friendly checkbox `"Placeholder log (suppress email)"` to the
  **LOG A VISIT** form (`../public/templates/report.html`) below the attempt
  checkbox, allowing players logging from the field to choose not to send
  initial notifications to the mailing list.
- Propagated the `suppress_email` flag from the dynamic `FormData` post in
  [report.php](../public/api/report.php) to the backend service.
- Refactored `ReportService::processVisit` to accept a default-false
  `bool $suppressEmail` parameter and wrap the `sendVisitReportEmail` dispatch
  call inside a conditional check.
- Added comprehensive unit testing coverage in
  [ReportServiceTest.php](../backend/tests/ReportServiceTest.php) using custom
  inline anonymous PHP classes that extend `ReportService` to spy on method
  execution. Tested both standard (email sent) and suppressed (no email sent)
  execution flows, achieving 100% test success.
- Verified that our custom checkbox is fully mobile-compliant and passes all
  automated E2E layout constraints using Playwright viewports testing.

### 25. Page Visibility Optimization & GPS Error Banner

- Implemented standard Page Visibility API integration to pause the continuous
  geolocation watch stream when the browser tab goes to the background or is
  minimized.
- Designed a reusable `VisibilityManager` JavaScript utility to handle
  visibilitychange event callbacks and check document visibility states.
- Replaced the continuous location tracking stream in `public/js/map.js` with
  visibility-controlled watch setups that clear browser-level watchPosition
  resources when hidden, and resume them when visible.
- Built a custom dark-mode glassmorphic `#gps-error-banner` warning element
  overlay styled inside `public/css/index.css` to alert players if GPS
  coordinates are unavailable.
- Configured geolocation success/error callbacks in `public/js/map.js` to
  automatically toggle the warning banner visibility.

### 26. Specific Game Leaderboard Deep-Linking

- Added frontend support for deep-linking directly to a specific game's
  leaderboard using hash parameters (`#leaderboard?game=[game_id]`) or query
  parameters (`?game=[game_id]`).
- Updated the canonical link constructor inside `public/js/app.js` to
  automatically index `#leaderboard?game=[game_id]` to
  `https://www.geodashing.org/?game=[game_id]`.
- Implemented global promise state caching for game context data loading
  (`window.gameContextLoaded`) to prevent race conditions during deep-linked
  route controller activations.
- Integrated URL hash rewriting inside the dropdown `#game-selector` change
  handler to seamlessly synchronize the active path while navigating
  leaderboards, ensuring that changing the game dynamically updates the URL, and
  resetting it to `#leaderboard` when switching back to the active game.
- Added comprehensive integration tests in `e2e/multi_game.spec.js` to verify
  specific game leaderboard deep-linking, context updates, and standings
  rendering.

### 27. Image Orientation Correction for Thumbnails

- Addressed EXIF orientation mismatch where thumbnail images displayed at
  incorrect orientations (rotated by 90 degrees) relative to their full-size
  counterparts.
- Implemented `readExifData` helper inside `MediaService.php` to fetch metadata
  safely.
- Enhanced `generateThumbnail` in `MediaService.php` to parse EXIF Orientation
  tags and automatically perform corresponding rotations/flips using PHP GD
  functions (`imagerotate` and `imageflip`) before resizing.
- Added comprehensive unit test coverage in `MediaServiceTest.php` simulating
  image uploads with specific EXIF orientation tags and asserting corrected
  thumbnail aspect/dimension layouts.
- Developed `backend/scripts/recreate_thumbnails.php` as a one-time-use
  administrative utility to retroactively correct and replace affected GCS
  thumbnails.

### 28. Native Google Group Subscription Option

- Added an opt-in checkbox to subscribe to the player mailing list
  (`dashers@geodashing.org`) during player registration.
- Persisted user preferences using a new `subscribe_group` boolean database
  column in the `users` table.
- Updated the backend email verification redirect flow to append `&subscribe=1`
  to the confirmation redirect URL upon successful account activation.
- Created a themed, glassmorphic mailing list card on the verification
  confirmation screen providing a mailto subscription button and clear copyable
  instructions as a backup.
- Added comprehensive unit test coverage in `AuthServiceTest.php` verifying
  subscription state storage and verification endpoint response.

### 29. Session Restoration on Email Verification Success

- Updated `AuthService::verifyEmail` to return the `username` upon verification,
  and updated `verify.php` to persist it in the active session variables. Issue
  #18

### 30. Containerized E2E Testing Server & Performance Optimization

- Replaced the single-threaded PHP built-in CLI server setup for E2E tests with
  a highly concurrent Apache + PHP 8.3 container environment in Docker Compose.
  Issue #21
- Shared the GCS emulator's network namespace
  (`network_mode: "service:fake-gcs-server"`) to maintain dynamic backend and
  frontend integration URLs without custom local hostname configuration.
- Updated the database connection library `Database.php` to resolve `DB_HOST`
  dynamically in testing mode.
- Reconfigured the GitHub Actions workflow (`ci-e2e.yml`) to start all services
  via Docker Compose, establishing 100% test parity between local dev and CI.
- Mocked external Google Maps API requests (elevation, timezone, geocoding) by
  routing them to a local mock API controller (`public/api/mock_maps.php`) via a
  constructor-injected base URL configuration, preventing production logic from
  checking E2E environment variables and reducing average test suite execution
  time from 4.5 minutes to 2.1 minutes (a 53% speedup).

### 31. Desktop User Navigation Dropdown Bug Fix

- Corrected the behavior of the user navigation dropdown trigger button on
  desktop, preventing it from logging the user out immediately upon click. Issue
  #19
- Re-labeled the dropdown trigger button to `👤 [Username] ▾` for clarity and
  clean visuals.
- Updated the E2E verification tests to reflect the new navigation label.

### 32. Lighthouse Audits CI Isolation

- Configured [lighthouse.spec.js](../e2e/lighthouse.spec.js) to skip Lighthouse
  audits in local development environments unless explicitly forced via
  `RUN_LIGHTHOUSE=true`. This avoids launching a separate Chromium debugger and
  running heavy audits locally, significantly reducing local test suite
  execution time while preserving full verification on CI.

### 33. Code Refactoring & Optimization (Phase 1, 2 & 3)

- **Phase 1**: Cleaned up redundant `require_once` statements for `Database.php`
  in [DashpointService.php](../backend/services/DashpointService.php) and
  commented-out autoloading logic in
  [MediaService.php](../backend/services/MediaService.php) to rely on the
  centralized Composer autoloader.
- **Phase 2**: Extracted duplicated cURL initialization, option setting,
  execution, and error checking logic into a centralized `makeApiCall` helper
  method in [GeoContextService.php](../backend/services/GeoContextService.php),
  reducing duplication in `getTimezoneOffset`, `getProvinceAndCountry`, and
  `getElevation`.
- **Phase 3**: Unified duplicated player score and previous hunt count SQL
  queries into a single helper method `getPlayerMailStats` within
  [ProfileService.php](../backend/services/ProfileService.php). Integrated it
  into [ReportService.php](../backend/services/ReportService.php),
  [EditService.php](../backend/services/EditService.php), and
  [catchup_emails.php](../backend/scripts/catchup_emails.php). Updated prepare
  statement mocks in
  [ReportServiceTest.php](../backend/tests/ReportServiceTest.php) and added test
  coverage for the helper in
  [ProfileServiceTest.php](../backend/tests/ProfileServiceTest.php).

### 34. Production Logging & Error Reporting

- Configured production error tracking using **Google Cloud Error Reporting**
  and the **Google Cloud Ops Agent** on the GCE production VM.
- Documented step-by-step setup instructions inside
  [admin_guide.md](admin_guide.md) including GCE default service account
  identification, IAM configuration, Ops Agent installation pipelines, and the
  custom `/etc/google-cloud-ops-agent/config.yaml` logging filters targeting
  rotated Apache access and error logs (`geodashing_error.log` and
  `geodashing_access.log`).

### 35. Python Style Guide & Type Safety Alignment

- Aligned the Python codebase in the project for full compliance with the
  updated style guide and strict typing rules.
- Added development requirements for type checking via `mypy` and `pyright` in
  `requirements-dev.txt` (later migrated to `pyproject.toml`).
- Configured path resolution using a root-level [pytest.ini](../pytest.ini) and
  [pyrightconfig.json](../pyrightconfig.json).
- Refactored imports in all Python scripts and test files to strictly use
  standard namespace style (`import package` or `import module`) and namespace
  calls, adhering to Google Python Style Guide principles.
- Fully annotated all function and method signatures with mandatory type hints
  across the entire Python codebase (e.g.,
  [db_utils.py](../backend/scripts/db_utils.py),
  [generate_game.py](../backend/scripts/generate_game.py),
  [generate_summary.py](../backend/scripts/generate_summary.py),
  [game_utils.py](../backend/scripts/game_utils.py), and all corresponding test
  suites under `backend/tests/`).
- Resolved all linter messages and complexity constraints to achieve a perfect
  10.00/10 rating under `pylint`, and verified that all type checking (`mypy`,
  `pyright`) and unit tests (`pytest`) execute cleanly with 0 errors.

### 36. Python Exact Type Refactoring

- Evaluated and eliminated type checking suppressions and `typing.Any` types
  across the backend Python modules.
- Refactored `mysql-connector` database cursor fetch operations to use precise
  tuple type-casting (e.g.,
  `tuple[str, str, float, float, str | None, str | None]`) instead of
  dynamically-inferred database union types.
- Aligned Google GenAI prompt and context lists to use
  `list[str | google.genai.types.File]` and history collections to use
  `list[google.genai.types.Content | google.genai.types.ContentDict]`, resolving
  list invariance errors on Gemini SDK integrations.
- Conformed test fixtures and variables under
  `backend/tests/test_generate_summary.py` to match defined TypedDict structures
  (`LogEntry`, `UploadContext`).
- Verified 100% test success (31/31 passed), 10.00/10 pylint rating, and 0
  errors under both `mypy` and `pyright`.

### 37. Export Game Data Relocation to Profile Menu

- Relocated the "Export Game Data" menu item from under the unauthenticated
  "Help" dropdown menu to the authenticated "Profile" dropdown menu (desktop)
  and "Player Actions" group (mobile).
- Restructured `public/js/app.js` navigation builders (`APP_NAVIGATION`,
  `initAuthState`) to construct the navigation links dynamically upon successful
  session verification.
- Updated the automated E2E test suite in `e2e/interaction.spec.js` to log in as
  `TestUser` prior to verifying the `#search` (Export Coordinates) overlay
  layout. Modified the desktop selector hover target to trigger the user profile
  dropdown (`#nav-auth-btn`) instead of the help dropdown.
- Configured higher timeout limits in `e2e/export.spec.js`
  (`test.setTimeout(90000)`) to prevent flaky execution timeouts on slow
  containerized CI environments.
- Confirmed that the client linter (`npm run lint`) and Playwright E2E tests run
  successfully with zero errors.

### 38. Completed Game Leaderboard URL Redirection

- Resolved an issue where navigating to a completed game's leaderboard via the
  menu showed the static hash `#leaderboard` instead of `#leaderboard?game=ID`,
  making it hard to share.
- Modified the frontend router in `public/js/app.js` to automatically redirect
  `#leaderboard` to `#leaderboard?game=ID` if the selected game context is
  different from the active game.
- Added comprehensive Playwright E2E integration tests in
  `e2e/multi_game.spec.js` using viewport-independent hash navigation to assert
  that selecting a completed game and loading the leaderboard updates the URL
  correctly.

### 39. Leaderboard Tie Handling & Visual Grouping (Strategy 4)

- Updated the backend
  [LeaderboardService.php](../backend/services/LeaderboardService.php) to rank
  players purely on points (`total_score`), removing temporal (`last_find_time`)
  tie-breaking and alphabetical username sorting in the ranking database logic.
- Updated
  [LeaderboardServiceTest.php](../backend/tests/LeaderboardServiceTest.php) to
  cover the new point-only tie ranking behavior (tied users receive identical
  ranks, skipping the next ranking index in standard competition style).
- Refactored [generate_summary.py](../backend/scripts/generate_summary.py)
  prompt builder and
  [test_generate_summary.py](../backend/tests/test_generate_summary.py) to
  format game summaries correctly when there are tied winners (designating them
  as `Winners (tied): UserA, UserB` instead of a single winner).
- Decoupled styling logic from frontend JS by implementing CSS classes in
  [index.css](../public/css/index.css) for leaderboard cells and visual
  bracketing layout.
- Modified the `#leaderboard` controller in
  [controllers.js](../public/js/controllers.js) to pre-process raw standings
  data into contiguous groups of ties, dynamically merging the rank cell using
  `rowspan` and formatting the rank with a `T` prefix (e.g. `T1`).
- Confirmed that all backend PHP/Python tests, linters, and frontend ESLint and
  Playwright integration tests pass successfully with zero errors.

### 40. GitHub Dependabot Configuration

- Added a new GitHub Dependabot configuration file
  [dependabot.yml](../.github/dependabot.yml) to enable weekly version updates.
- Enabled version tracking for the project's dependency ecosystems: npm,
  composer, pip, and github-actions.

### 41. E2E Gemini Model and System Instructions Validation Suite

- Designed and implemented a manual, on-demand end-to-end evaluation suite to
  validate new Gemini models and `summary_system_instructions.txt` changes
  against static log benchmarks.
- Created
  [test_summary_evaluation.py](../backend/tests/test_summary_evaluation.py)
  containing a static log parser, a custom rule-based HTML validator (checking
  tags whitelist, XHTML self-closing void tags, absolute SPA links, and image
  thumbnail hierarchies), and an LLM-as-a-Judge API grader with a strict score
  threshold of $\ge 4/5$.
- Created developer documentation
  [gemini_model_evaluation.md](gemini_model_evaluation.md) detailing
  configuration setup and manual run commands.
- Verified 100% test success (including skipped status by default) and a perfect
  10.00/10 pylint code rating across the entire test suite.

### 42. PHPUnit IDE Test Discovery Configuration

- Created a standard [phpunit.xml](../phpunit.xml) configuration file at the
  project root to target the PHPUnit test suite located in `backend/tests/` and
  bootstrap the composer autoloader.
- Configured `.vscode/settings.json` with PHPUnit binary path
  (`vendor/bin/phpunit`) and configuration file mappings (`phpunit.xml`) to
  allow popular PHPUnit test explorer extensions to automatically discover and
  display unit tests in the IDE's Testing tab.
- Verified that all unit tests and linters execute successfully with 0 errors.

### 43. GitHub Actions Workflow Permissions Hardening

- Hardened all GitHub Actions workflow files to adhere to the principle of least
  privilege.
- Added explicit root-level `permissions: { contents: read }` configurations to
  all workflow files:
  - [.github/workflows/ci-e2e.yml](../.github/workflows/ci-e2e.yml)
  - `.github/workflows/ci-js-lint.yml` (later consolidated into
    `ci-verification.yml`)
  - `.github/workflows/ci-php.yml` (later consolidated into
    `ci-verification.yml`)
  - `.github/workflows/ci-python.yml` (later consolidated into
    `ci-verification.yml`)
  - `.github/workflows/typecheck.yml` (later consolidated into
    `ci-verification.yml`)
- Verified that all workflows retain their exact functionality and pass all
  local test, linting, and type checking pipelines.

### 44. User Photo Captions

- Extended the database JSON schema for visits photos to support an optional
  `caption` field.
- Implemented photo captions in both Log Visit and Edit Log UI. Tapping a photo
  thumbnail opens a glassmorphic modal overlay to add/edit a caption up to 200
  characters.
- Modified [MediaService.php](../backend/services/MediaService.php) to embed the
  caption into the physical JPEG image metadata (IPTC Tag `2#120`
  Caption/Abstract) using PHP's native `iptcembed()` function to keep the
  pipeline dependency-free.
- Updated [EditService.php](../backend/services/EditService.php),
  [report.php](../public/api/report.php), and [edit.php](../public/api/edit.php)
  to process and store updated captions in the database.
- Integrated captions underneath photo thumbnails in visit report notification
  emails ([MailerTrait.php](../backend/services/MailerTrait.php)).
- Updated the Gemini AI game summary generation pipeline
  ([generate_summary.py](../backend/scripts/generate_summary.py)) to parse photo
  captions and include them in the prompt context.
- Added comprehensive unit testing coverage for caption handling in
  [MediaServiceTest.php](../backend/tests/MediaServiceTest.php),
  [EditServiceTest.php](../backend/tests/EditServiceTest.php), and
  [test_generate_summary.py](../backend/tests/test_generate_summary.py).
- Created a new Playwright E2E integration test case inside
  [upload.spec.js](../e2e/upload.spec.js) to automate the full user flow
  (attaching a photo, opening the glassmorphic modal, typing/saving a caption,
  verifying preview badges, submitting the report, and verifying the ledger
  details render the saved caption correctly).
- Verified that all E2E tests, PHPUnit tests, and Python tests pass cleanly with
  zero linting or type-checking issues.

### 45. Game Generation Performance Optimization

- Optimized the server-side Python game generation engine
  [generate_game.py](../backend/scripts/generate_game.py) to achieve a 100x
  performance improvement when generating 33,000+ dashpoints.
- Eliminated the slow global `union_all()` and `difference()` geometry
  operations on the 10m Natural Earth shapefiles.
- Implemented `subdivide_geometry` to partition large landmass and lake polygons
  into smaller grid-based pieces (max metric size 1,000,000 meters) to keep
  vertex counts low.
- Implemented a hierarchical spatial query system: performing a fast vectorized
  **Point-in-Polygon (PIP)** check first via `shapely.contains` to immediately
  accept points on land, followed by localized `STRtree` bounding box checks and
  buffer intersections only for boundary candidates.
- Explicitly added `numpy>=2.4.6` to the python dependencies inside
  `requirements.txt` (later migrated to `pyproject.toml`).
- Updated [admin_guide.md](admin_guide.md) documenting the optimized
  hierarchical spatial indexing mechanics.
- Verified that all 32 Python pytest unit tests, linters, and type checkers pass
  successfully with zero issues.

### 46. Pre-Commit Hook & Unified CI Verification Integration

- Integrated the `pre-commit` framework to unify the local and remote code
  verification pipelines.
- Added `pre-commit` to development dependencies inside `requirements-dev.txt`
  (later migrated to `pyproject.toml`).
- Configured a root-level [.pre-commit-config.yaml](../.pre-commit-config.yaml)
  containing local system-level hooks for Python linting (`pylint`), type
  checking (`mypy`, `pyright`), unit testing (`pytest`), JavaScript linting
  (`eslint`), and PHP linting and testing (`phpcs`, `phpunit`).
- Implemented `pass_filenames: false` across all local hooks to force
  full-codebase verification on every run and prevent partial-check drift.
- Consolidated four legacy GitHub Actions workflows (`ci-python.yml`,
  `typecheck.yml`, `ci-php.yml`, `ci-js-lint.yml`) into a single, unified
  [.github/workflows/ci-verification.yml](../.github/workflows/ci-verification.yml)
  file.
- Verified that all local pre-commit hooks execute and pass successfully with
  zero errors.

### 47. Map-Screen Proximity Radar HUD (Option 3)

- Implemented a mobile-HUD proximity radar panel directly on the main map
  interface (`public/index.html` and `public/css/index.css`), leveraging
  glassmorphism and pulsing keyframe animations for high visual quality.
- Updated user marker location tracking inside `public/js/map.js` to calculate a
  rolling coordinate average over the last 3 GPS ticks, mitigating mobile GPS
  coordinate jitter.
- Designed client-side mathematical tracking calculations using the Haversine
  equation to check the user's distance to active game dashpoints.
- Implemented a multi-point lock prioritizing the closest dashpoint, but locking
  focus onto the target once inside the 100m threshold.
- Integrated a proximity warning hysteresis buffer (unlocking/exiting range
  state only at $> 110$m while entering at $\le 100$m) to prevent layout
  flashing.
- Developed battery-saving dynamic geolocation gating: clearing tracking
  watchers when navigating to other SPA screens (`routeLoaded` listener) or when
  the tab is hidden (`visibilitychange`), and downgrading GPS accuracy
  (`enableHighAccuracy: false`) when distance is $> 500$m.
- Appended a neon polyline overlay on the Google Map linking the player to the
  nearest locked dashpoint.
- Created a robust E2E test suite in `e2e/radar.spec.js` asserting all 9
  tracking, hysteresis, UI collapsing, routing sleep, visibility sleep, and
  battery accuracy gating behaviors using coordinate-flushing helpers and
  `expect.poll` async assertions.
- Verified that all linters (`npm run lint`), pre-commit hooks, and Playwright
  tests pass successfully on Chrome, iPhone, and Pixel layouts.

### 48. Actual Log Locations on Map (Zoom >= 15)

- Implemented frontend and backend components to display the actual physical
  locations of user logs/visits on the map when zoomed in sufficiently (Zoom >=
  15).
- Created a new method `searchVisitsRegion` in
  [SearchService.php](../backend/services/SearchService.php) utilizing MySQL
  spatial coordinates to retrieve approved visits in the bounding box, with full
  support for anti-meridian Date Line query bifurcation.
- Exposed the new backend query through a dedicated public API endpoint
  [search_visits.php](../public/api/search_visits.php).
- Modified the frontend map controller [map.js](../public/js/map.js) to track
  `activeVisitMarkers`. Added logic in `idle` and `zoom_changed` map event
  listeners to trigger dynamic visit log refreshes when zoom level is >= 15, and
  clear them below zoom 15.
- Styled map markers elegantly in [index.css](../public/css/index.css) using
  glassmorphism styling tokens. Added green glowing dots for successful visits,
  yellow glowing dots for attempts, and small badges showing player usernames
  next to the dots. Added CSS transitions to animate hover states.
- Bound click handlers to visit markers that navigate directly to the respective
  dashpoint hash route (`#dashpoint?id=...`).
- Wrote extensive unit tests in
  [SearchServiceTest.php](../backend/tests/SearchServiceTest.php) and designed a
  Playwright integration test suite in
  [visit_markers.spec.js](../e2e/visit_markers.spec.js) verifying rendering,
  zoom visibility toggles, color differentiation, and redirection paths.
- Verified that all unit tests, linters, type checkers, and Playwright tests
  pass successfully with 0 errors.

### 49. Node.js 24 Synchronization & Environment Alignment

- Standardized the project runtime environment to Node.js `24.16.0` (Node 24
  LTS) across development, GitHub Actions CI, and production.
- Added a repository root [.nvmrc](../.nvmrc) file pinned to `24.16.0` to enable
  automatic version switching via `nvm use`.
- Updated NVM local terminal defaults to Node 24 (`nvm alias default 24`) and
  confirmed zero `EBADENGINE` warnings during `npm ci`.

### 50. Feature Summary Email Tracking (Git Tags)

- Established Git tag tracking pattern (`email-summary/YYYY-MM-DD`) to mark
  commits corresponding to sent feature summary emails.
- Initialized baseline tag `email-summary/2026-07-22` at commit `1c0aaf0` so
  that Antigravity can dynamically inspect `git log <latest-email-tag>..HEAD`
  when drafting future emails.

### 51. Debian 12 Python Development Environment & `uv` Integration

- Standardized local Python environment setup on Debian 12 developer
  workstations using `uv` (Astral) to provision and manage Python 3.12
  (`CPython 3.12.3`) pinned via a root `.python-version` file inside `.venv`.
- Required installation via `curl -LsSf https://astral.sh/uv/install.sh | sh`
  (`-L` flag mandatory for URL redirects).
- Mandated virtual environment creation via `uv venv` (reading
  `.python-version`) and package synchronization via
  `uv pip install -r requirements.txt -r requirements-dev.txt`.
- Configured GitHub Actions CI (`ci-verification.yml`) to consume
  `python-version-file: '.python-version'`, ensuring 100% version lock parity
  across dev, CI, and production.
- Verified that all Python tests (`pytest backend/`), linters
  (`pylint backend/`), and type checkers (`.venv/bin/mypy backend/`) run cleanly
  with zero errors under Python 3.12.3.

### 52. Gemini API Upgrade & Sampling Parameter Deprecation Compliance

- Audited all Gemini API calls and project configurations against the latest
  Google GenAI specification updates
  ([Sampling Parameter Deprecation](https://ai.google.dev/gemini-api/docs/latest-model#sampling-parameter-deprecation)).
- Removed deprecated `temperature=0.0` parameter from `GenerateContentConfig` in
  [test_summary_evaluation.py](../backend/tests/test_summary_evaluation.py).
- Upgraded default model references from `gemini-3.5-flash` to
  `gemini-3.6-flash` across configurations
  ([config.ini.example](../backend/config.ini.example)) and documentation
  ([admin_guide.md](admin_guide.md),
  [gemini_model_evaluation.md](gemini_model_evaluation.md)).
- Updated repository Gemini rules (`.agents/rules/gemini_api.md`, later moved to
  global rules) to mandate stripping deprecated sampling parameters
  (`temperature`, `top_p`, `top_k`) and prohibiting prefilled `model` turns.

### 53. Dashpoint Reroll during Game Preview (#67)

- Created git branch `feature/reroll` to implement community dashpoint rerolling
  during the game preview window.
- Added `dashpoint_rerolls` table DDL to [schema.sql](../schema.sql) and updated
  [e2e/setup-test-db.sh](../e2e/setup-test-db.sh) to record audit history.
- Added a `[reroll]` configuration section to
  [config.ini.example](../backend/config.ini.example) with `REROLL_ENABLED`,
  `REROLL_MAX_RADIUS_KM`, `REROLL_MAX_PER_PLAYER`, and
  `REROLL_NOTIFICATION_EMAIL`.
- Built [reroll_dashpoint.py](../backend/scripts/reroll_dashpoint.py) with
  derived mathematical constants (`EARTH_RADIUS_KM`, `KM_PER_DEGREE_LAT`,
  `MIN_COS_LAT_FLOOR`, `MIN_REROLL_RADIUS_KM`), enforcing sequential candidate
  evaluation and a minimum 100m relocation distance.
- Removed legacy alias `_build_spatial_filter` from
  [generate_game.py](../backend/scripts/generate_game.py) in favor of direct
  `build_spatial_filter` calls.
- Implemented [RerollService.php](../backend/services/RerollService.php)
  enforcing preview lifecycle status, player find history ($\ge 1$), per-player
  quota ($< 3$), and single-reroll per dashpoint constraint.
- Resolved coordinate axis swap bug by using explicit geographic functions
  `ST_Latitude()` and `ST_Longitude()` instead of Cartesian functions `ST_Y()`
  and `ST_X()` in `RerollService.php`.
- Added a `--verbose` flag to `reroll_dashpoint.py` and a `verbose` argument to
  `generate_game.py`'s spatial filter initialization, suppressing progress
  logging on standard output to prevent PHP `json_decode()` parsing failures
  unless explicitly enabled by a human user.
- Extended session authentication endpoint [auth.php](../public/api/auth.php)
  and frontend client [api.js](../public/js/api.js) to accept a `game_id`
  parameter and return the logged-in user's used reroll count.
- Designed and built an inline expandable form (`#dp-reroll-form`) in
  [dashpoint.html](../public/templates/dashpoint.html) and
  [controllers.js](../public/js/controllers.js) to collect, validate (non-empty,
  < 100 characters), and transmit the reroll reason, showing remaining quotas
  dynamically and disabling the button once the user's quota is exhausted.
- Added general disabled button styling (`.btn:disabled`) in
  [index.css](../public/css/index.css) to gray out disabled elements and set the
  cursor to `not-allowed`.
- Isolated parallel Playwright E2E browser workers in
  [reroll.spec.js](../e2e/reroll.spec.js) by routing each project to its own
  distinct preview dashpoint (`GD002-AAAA`, `GD002-AAAB`, `GD002-AAAC` seeded in
  [setup-test-db.sh](../e2e/setup-test-db.sh)) and enforcing serial execution
  within each browser suite.
- Added `sendRerollNotificationEmail` to
  [MailerTrait.php](../backend/services/MailerTrait.php) linking new coordinates
  to the Geodashing SPA map page (`#dashpoint?id=...`), and enhanced it to query
  [GeoContextService.php](../backend/services/GeoContextService.php) to output
  geographic context (e.g. "30 miles northeast of Town, State") for the original
  location.
- Exposed reroll configuration in [auth.php](../public/api/auth.php) and
  implemented public REST endpoint [reroll.php](../public/api/reroll.php) with
  CSRF header protection.
- Updated UI templates [dashpoint.html](../public/templates/dashpoint.html),
  frontend controllers [controllers.js](../public/js/controllers.js) &
  [api.js](../public/js/api.js), and CSS styles
  [index.css](../public/css/index.css).

### 54. Gemini 3.7 Flash Upgrade & Configurable Thinking Level

- Upgraded default model references from `gemini-3.6-flash` to
  `gemini-3.7-flash` across configurations
  ([config.ini.example](../backend/config.ini.example)), evaluation suites
  ([test_summary_evaluation.py](../backend/tests/test_summary_evaluation.py)),
  and documentation ([admin_guide.md](admin_guide.md),
  [gemini_model_evaluation.md](gemini_model_evaluation.md)).
- Added configurable reasoning support via `GEMINI_THINKING_LEVEL` (defaulting
  to `"medium"` in examples) across `configure_environment()` and
  `_generate_summary()` in
  [generate_summary.py](../backend/scripts/generate_summary.py), instantiating
  `google.genai.types.ThinkingConfig(thinking_level=...)`.
- Audited API compliance against Gemini 3.x specifications: confirmed absence of
  deprecated sampling parameters (`temperature`, `top_p`, `top_k`), absence of
  `candidate_count`, adherence to turn validation rules without prefilled model
  turns, and updated dependencies to `google-genai>=2.16.0`.
- Expanded unit tests in
  [test_generate_summary.py](../backend/tests/test_generate_summary.py) to cover
  thinking level parsing and configuration loading.

### 55. Automated End-of-Month Game Turnover & Ops Agent Alerting

- Implemented full end-of-month game lifecycle automation triggered via
  `python -m backend.scripts.game_utils --rollover [--dry-run]`.
- Enforced strict duplicate prevention in
  [generate_game.py](../backend/scripts/generate_game.py) and
  [game_utils.py](../backend/scripts/game_utils.py) checking `YEAR(start_time)`
  and `MONTH(start_time)`.
- Added pre-planned game titles catalog in
  [data/game_titles.json](../data/game_titles.json) covering 2026-08 through
  2028-05 (including reusable `_prompt` metadata template for LLM title
  generation), with automatic fallback formatting for unlisted dates.
- Added `[game]` configuration block in
  [config.ini.example](../backend/config.ini.example) and
  [config.ini](../backend/config.ini) supporting `DEFAULT_DASHPOINT_COUNT`,
  `TIMEZONE` (`America/New_York`), and `SEND_TURNOVER_ANNOUNCEMENT`.
- Built automated announcement email pipeline in `game_utils.py` formatting
  multipart HTML and text fallbacks announcing the new active game and upcoming
  preview game to players (`MAILING_LIST_ADDRESS`) via Gmail REST API.
- Implemented fail-fast error handling (exit code 1) for missing/duplicate
  preview games and email dispatch failures to trigger Google Cloud Ops Agent
  and Cloud Alerting (suppressing player emails on failure).
- Added comprehensive unit tests in
  [test_game_utils.py](../backend/tests/test_game_utils.py) and
  [test_generate_game.py](../backend/tests/test_generate_game.py).
- Documented operational cron schedules, manual execution flags, Ops Agent
  receiver pipelines, and Cloud Monitoring alert policies in
  [admin_guide.md](admin_guide.md) and [game_rollover.md](game_rollover.md).

### 56. Migration to Gemini Interactions API

- Migrated summary generation in
  [generate_summary.py](../backend/scripts/generate_summary.py) and evaluation
  in [test_summary_evaluation.py](../backend/tests/test_summary_evaluation.py)
  to Google GenAI's **Interactions API** (`client.interactions.create()`).
- Replaced all legacy `google.genai.types` wrapper objects
  (`GenerateContentConfig`, `ThinkingConfig`, `ThinkingLevel`, `Content`,
  `Part`) with strict, granular `TypedDict` and `Literal` structures
  (`TextContentDict`, `ImageContentDict`, `UserInputStepDict`,
  `ModelOutputStepDict`, `GenerationConfigDict`).
- Maintained strict typing without `typing.Any` overuse across prompt
  construction, few-shot step history loading, and model configuration.

### 57. Quality Improvements Phase 1: Core Logic, Scoring Documentation, Leaderboard & Sitemap

- Clarified scoring documentation in
  [public/templates/how-to.html](../public/templates/how-to.html) and code
  comments in
  [backend/services/ReportService.php](../backend/services/ReportService.php) to
  document exact game rules (same-day finds share identical point values: 3
  points if 0 previous claims, 2 points if 1 previous claim, and 1 point if 2+
  previous claims).
- Configured default PHP timezone to UTC via `date_default_timezone_set('UTC')`
  in [backend/session.php](../backend/session.php) for consistent date parsing
  across environments.
- Updated
  [backend/services/LeaderboardService.php](../backend/services/LeaderboardService.php)
  to exclude 0-point attempts from `total_finds` using
  `SUM(CASE WHEN v.is_attempt = 0 THEN 1 ELSE 0 END)`.
- Updated
  [backend/services/ProfileService.php](../backend/services/ProfileService.php)
  `getPlayerMailStats()` to filter visits with `status = 'approved'`.
- Fixed double XML escaping in
  [backend/services/SitemapService.php](../backend/services/SitemapService.php)
  by passing URLs directly to `\XMLWriter::writeElement()`.
- Expanded unit test coverage in
  [backend/tests/LeaderboardServiceTest.php](../backend/tests/LeaderboardServiceTest.php)
  and
  [backend/tests/SitemapServiceTest.php](../backend/tests/SitemapServiceTest.php).

### 58. Quality Improvements Phase 2: Python CLI Validator & Timestamp Generation Consistency

- Updated `HTMLFragmentValidator` in
  [backend/scripts/game_utils.py](../backend/scripts/game_utils.py) with
  `VOID_TAGS = {'br', 'hr', 'img'}` and extracted attribute helpers
  (`_validate_anchor_attributes`, `_validate_image_attributes`), allowing
  standard HTML5 void elements without self-closing XHTML tags.
- Replaced `now.replace(...)` timestamp logic in
  [backend/scripts/generate_game.py](../backend/scripts/generate_game.py) with
  explicit `datetime.datetime(year, month, ...)` construction for reliable
  start/end date calculation.
- Expanded unit tests in
  [backend/tests/test_game_utils.py](../backend/tests/test_game_utils.py) to
  cover HTML5 void tag parsing and standalone image validation.

### 59. Quality Improvements Phase 3: Media Lifecycle & Storage Hygiene

- Enhanced `MediaService::deletePhotos()` in
  [backend/services/MediaService.php](../backend/services/MediaService.php) to
  automatically identify, derive, and delete companion `_thumb` thumbnail files
  in Google Cloud Storage when photos are removed.
- Implemented transactional cleanup in
  [public/api/report.php](../public/api/report.php) to immediately delete
  uploaded GCS images if `ReportService::processVisit()` rejects the visit or
  fails.
- Supported `APP_ENV=testing` for `MediaService` initialization in
  [public/api/edit.php](../public/api/edit.php).
- Added unit tests in
  [backend/tests/MediaServiceTest.php](../backend/tests/MediaServiceTest.php)
  verifying companion thumbnail deletion.

### 60. Quality Improvements Phase 4: Spatial Indexing & Query Optimization

- Added
  `CREATE SPATIAL INDEX idx_visits_reported_location ON visits (reported_location);`
  to [schema.sql](../schema.sql).
- Refactored `searchRegion()` and `searchVisitsRegion()` in
  [backend/services/SearchService.php](../backend/services/SearchService.php) to
  construct WKT bounding polygons and utilize MySQL's spatial relation operator
  `MBRContains(ST_GeomFromText(...), location)`, eliminating row-by-row function
  scans and leveraging MySQL's R-Tree spatial indexes.
- Maintained Anti-Meridian Date Line crossing support using bifurcated polygon
  checks with `OR`.
- Updated unit test expectations in
  [backend/tests/SearchServiceTest.php](../backend/tests/SearchServiceTest.php).

### 61. Quality Improvements Phase 5: Frontend UI/UX, Memory Management & Race Conditions

- Replaced hardcoded production domain in
  [public/js/controllers.js](../public/js/controllers.js) user profile activity
  links with relative SPA hash navigation (`#dashpoint?id=...`).
- Fixed double HTML entity escaping on leaderboard game titles by removing
  redundant `escapeHTML()` call inside `.innerText` assignment.
- Added `URL.revokeObjectURL()` memory lifecycle management to photo preview
  rendering loops in both `#report` and `#dashpoint` edit modals.
- Integrated `AbortController` in [public/js/map.js](../public/js/map.js) to
  cancel inflight bounding box requests on subsequent map movements, eliminating
  out-of-order race conditions.

### 62. Python 3.14 Runtime & UV Packaging Migration, Dependabot & System Cron Integration

- Migrated Python project dependency management from legacy `requirements.txt`
  and `requirements-dev.txt` to PEP 621 standard
  [pyproject.toml](../pyproject.toml) configured with `[dependency-groups]`
  (`dev`) and `[tool.uv]`.
- Updated the pinned Python runtime in [.python-version](../.python-version)
  from `3.12.3` to `3.14`.
- Updated GitHub Dependabot configuration in
  [.github/dependabot.yml](../.github/dependabot.yml) to track Python
  dependencies via `package-ecosystem: "uv"`.
- Updated [.pre-commit-config.yaml](../.pre-commit-config.yaml) to invoke Python
  linters, type checkers, and test runners (`pylint`, `mypy`, `pyright`,
  `pytest`) using `uv run`.
- Reconfigured GitHub Actions CI workflow in
  [.github/workflows/ci-verification.yml](../.github/workflows/ci-verification.yml)
  to use `astral-sh/setup-uv@v5` with `enable-cache: true`,
  `uv sync --all-groups`, and `uv run pre-commit run --all-files`.
- Updated production cron configuration in [docs/admin_guide.md](admin_guide.md)
  and [docs/game_rollover.md](game_rollover.md) to document
  `/etc/cron.d/geodashing-turnover` using
  `uv run python -m backend.scripts.game_utils --rollover`.

### 63. Gemini 3.8 Flash Evaluation and Adoption

- Evaluated Google GenAI's `gemini-3.8-flash` model on the end-to-end benchmark
  evaluation suite
  ([test_summary_evaluation.py](../backend/tests/test_summary_evaluation.py))
  across 4 historical game datasets
  ([summary_examples](../data/summary_examples/)).
- Confirmed 100% test pass rate with perfect 5/5 scores across all evaluation
  metrics (Tone, Accuracy, and Narrative Quality) as evaluated by LLM-as-a-Judge
  (`gemini-3.7-flash`), and full compliance with deterministic HTML rules
  (semantic tags, self-closing void tags, absolute SPA links, and
  thumbnail-wrapped photos).
- Upgraded the default AI summarizer model reference to `gemini-3.8-flash`
  across configurations ([config.ini.example](../backend/config.ini.example)),
  unit test configurations
  ([test_generate_summary.py](../backend/tests/test_generate_summary.py)),
  fallback judge settings in the evaluation suite
  ([test_summary_evaluation.py](../backend/tests/test_summary_evaluation.py)),
  and administrative documentation ([admin_guide.md](admin_guide.md),
  [gemini_model_evaluation.md](gemini_model_evaluation.md)).

### 64. Client UI Review, CSS Decoupling & Web Standards Modernization

- Conducted a comprehensive UI/UX, web standards, and security audit of the
  client frontend codebase across all templates, styles, and scripts.
- Decoupled all inline styles (`style="..."`) from markup across
  [public/index.html](../public/index.html) and all 10 templates in
  `public/templates/` ([about.html](../public/templates/about.html),
  [contact.html](../public/templates/contact.html),
  [dashpoint.html](../public/templates/dashpoint.html),
  [edit.html](../public/templates/edit.html),
  [how-to.html](../public/templates/how-to.html),
  [leaderboard.html](../public/templates/leaderboard.html),
  [profile.html](../public/templates/profile.html),
  [report.html](../public/templates/report.html),
  [search.html](../public/templates/search.html), etc.) into reusable CSS
  classes in [public/css/index.css](../public/css/index.css).
- Removed dynamic inline style injections across JavaScript modules
  ([public/js/controllers.js](../public/js/controllers.js),
  [public/js/map.js](../public/js/map.js),
  [public/js/app.js](../public/js/app.js)), replacing programmatic element
  styling with modular CSS component classes (`.visit-card`, `.visit-header`,
  `.edit-photo-wrapper`, `.edit-photo-delete-btn`, `.map-location-btn`,
  `.alert-success`, `.alert-warning`, `.profile-card`, etc.).
- Converted inline event property assignments (`.onclick`) in modal overlays and
  HUD toggles to `addEventListener('click', ...)` for proper event lifecycle
  hygiene.
- Hardened external links with `rel="noopener noreferrer"` across templates and
  updated `window.open` calls in
  [public/js/controllers.js](../public/js/controllers.js) to prevent reverse
  tabnabbing.
- Populated [public/site.webmanifest](../public/site.webmanifest) with
  application metadata (`name`, `short_name`) and dark terminal theme colors
  (`#09090b`) to eliminate Lighthouse PWA warnings.

### 65. Private Dashpoint Tagging Feature

- Implemented a private, player-specific dashpoint tagging system allowing users
  to mark dashpoints using 4 Google Maps POI palette color and shape
  combinations (Google Blue Star, Google Purple Diamond, Google Deep Orange
  Triangle, and Google Magenta Square).
- **Database Schema**: Added `user_dashpoint_tags` table in
  [schema.sql](../schema.sql) with compound primary key
  `(user_id, dashpoint_id)` and foreign keys referencing `users(id)` and
  `dashpoints(id)` with `ON DELETE CASCADE`.
- **Feature Flag & Allowlist Rollout**: Added a `[tags]` section to
  [backend/config.ini](../backend/config.ini) and
  [backend/config.ini.example](../backend/config.ini.example) with
  `TAGS_ENABLED` (boolean) and `TAGS_ALLOWLIST` (comma-separated usernames),
  enabling safe dark deployment and testing before public game launch without
  code redeployment.
- **Backend Service & REST API**:
  - Implemented
    [backend/services/TagService.php](../backend/services/TagService.php)
    handling palette verification, user permissions, dashpoint modifiability
    constraints, upserting, and deletion.
  - Integrated tag purging in
    [backend/services/RerollService.php](../backend/services/RerollService.php)
    so that preview dashpoint rerolls automatically purge any user tags across
    all players.
  - Created RESTful endpoint
    [public/api/user_tags.php](../public/api/user_tags.php) (`GET`, `POST`,
    `DELETE`) with CSRF protection and session authentication.
  - Fixed a false-positive HTTP 413 ("Request Entity Too Large") check in
    [backend/session.php](../backend/session.php) for JSON POST requests by
    checking `post_max_size` against raw content length rather than relying on
    form-data `$_POST` array population.
- **Frontend UI & Performance Optimization (Approach B)**:
  - Avoided database join overhead on rapid map panning by creating a dedicated
    game-level dictionary loader (`API.loadUserTags(gameId)`) in
    [public/js/api.js](../public/js/api.js) with promise deduplication and
    client-side optimistic mutation preservation.
  - Added accessible tag swatch controls with 44×44px touch targets and full
    ARIA states in
    [public/templates/dashpoint.html](../public/templates/dashpoint.html) and
    styled in [public/css/index.css](../public/css/index.css).
  - Extended [public/js/map.js](../public/js/map.js) to render subtle corner
    badges on map pins using SVG glyphs and non-blocking pointer events
    (`pointer-events: none`).
  - Added automatic state invalidation on session logout in `api.js` and game
    context changes in [public/js/app.js](../public/js/app.js).
- **Testing & Verification**:
  - Created
    [backend/tests/TagServiceTest.php](../backend/tests/TagServiceTest.php) with
    14 unit test scenarios covering configuration toggles, allowlists, game
    status rules, palette constraints, and reroll cleanup (all 90 PHPUnit tests
    pass).
  - Created [e2e/tagging.spec.js](../e2e/tagging.spec.js) verifying guest
    invisibility, allowlist gating, active game tagging and clearing, preview
    game tagging, and historical game read-only constraints across Desktop
    Chrome, iPhone 12 (WebKit), and Pixel 7 (all 15 Playwright tests pass).

### 66. Multi-Browser & Cross-Device Tag Synchronization

- Implemented an eventual consistency synchronization mechanism ensuring private
  dashpoint tags synchronize across multiple open browser instances, mobile
  devices, and desktop tabs within 60–90 seconds, with immediate (<1s) refresh
  on tab focus and instant (0ms) same-device cross-tab synchronization.
- **Backend ETag & Concurrency Optimization**:
  - Added deterministic stable ETag generation via `TagService::generateETag()`
    (`ksort()` and SQL `ORDER BY udt.dashpoint_id ASC`).
  - Added HTTP `ETag`, `Cache-Control: private, no-cache`, `Vary: Cookie`, and
    normalized `304 Not Modified` handling in
    [public/api/user_tags.php](../public/api/user_tags.php) (stripping Apache
    `W/` prefixes).
  - Released exclusive PHP session file locks on `GET` requests immediately via
    `session_write_close()` to prevent background polling from blocking
    concurrent operations.
- **Frontend Three-Tier Synchronization Layer**:
  - Implemented same-device multi-tab synchronization using HTML5
    `BroadcastChannel('geodashing_tags')` in
    [public/js/api.js](../public/js/api.js) with defensive envelope validation
    (`action`, `gameId`, `dashpointId`).
  - Implemented 60-second TTL cache invalidation and per-game metadata tracking
    (`_userTagsMeta`).
  - Added in-flight mutation protection (`_inFlightMutations`) in `api.js` to
    prevent background sync responses from clobbering active optimistic user
    updates.
  - Linked background heartbeat and focus revalidation to `VisibilityManager`
    (revalidating on tab resume if older than 30s, pausing when hidden).
  - Wired `userTagsChanged` events into [public/js/map.js](../public/js/map.js)
    (updating pin badges) and
    [public/js/controllers.js](../public/js/controllers.js) (updating open
    `#dashpoint` view swatches in real time).
- **Testing & Quality**:
  - Added unit test coverage in
    [backend/tests/TagServiceTest.php](../backend/tests/TagServiceTest.php)
    verifying deterministic ETag stability (92/92 tests pass).
  - Added multi-page cross-tab synchronization test case in
    [e2e/tagging.spec.js](../e2e/tagging.spec.js).
  - Confirmed 0 errors across ESLint, PHPCS, and PHPUnit.

### 67. CI Playwright E2E Stabilization & Radar Proximity Isolation

- Resolved CI E2E test failures on GitHub Actions run #35898406345 across
  `e2e/radar.spec.js` and `e2e/tagging.spec.js`.
- **Proximity Radar Collision Fix**:
  - Relocated mock dashpoints `GD001-AAAB` (to Brooklyn
    `POINT(40.6782 -73.9442)`) and `GD001-AAAC` (to Queens
    `POINT(40.7282 -73.7949)`) in
    [e2e/setup-test-db.sh](../e2e/setup-test-db.sh).
  - Prevents proximity collision where `GD001-AAAB` was only 168.6m from the
    radar test approach coordinate `(40.7150, -74.0060)`, ensuring the HUD
    reliably isolates `GD001-AAAA` (244.6m) without stealing focus.
- **CI Tagging Allowlist Parity**:
  - Configured [.github/workflows/ci-e2e.yml](../.github/workflows/ci-e2e.yml)
    to write `[tags]` with `TAGS_ENABLED = false` and
    `TAGS_ALLOWLIST = "TestUser"` into the generated `backend/config.ini`.
  - Added constructor-level environment variable overrides for `TAGS_ENABLED`
    and `TAGS_ALLOWLIST` in
    [backend/services/TagService.php](../backend/services/TagService.php) when
    config is loaded from file, while keeping unit-test-injected config arrays
    completely pure.
  - Added `TestUser` to local `backend/config.ini` for local testing parity.
  - Added unit test in
    [backend/tests/TagServiceTest.php](../backend/tests/TagServiceTest.php)
    covering environment variable overrides (93/93 tests pass).

### 68. Google Maps API Deprecation Cleanup

- Updated [public/js/map.js](../public/js/map.js) to resolve console deprecation
  warnings from the Google Maps JavaScript API (v3.53+):
  - Appended `pinView` directly (`container.appendChild(pinView)`) instead of
    accessing the deprecated `pinView.element` property on `PinElement`.
  - Migrated marker click handlers on `AdvancedMarkerElement` instances to
    native DOM `addEventListener('gmp-click', ...)` instead of deprecated
    `marker.addListener(...)`.
- Verified with ESLint (0 errors) and Playwright map tests
  (`map_navigation.spec.js`, `visit_markers.spec.js`) confirming zero
  deprecation warnings in the browser console.

### 69. Zoom Level Preservation on In-Map Marker Clicks

- Disentangled marker click interactions from external deep-link navigation in
  the SPA:
  - Previously, clicking any map marker or visit pin routed to
    `#dashpoint?id=...`, which unconditionally reset `map.setZoom(10)` and
    `map.setCenter(...)` (originally introduced for direct URL navigation in
    commit `8074292`).
  - Implemented in-memory marker tracking (`window._openedFromMapMarkerId`) and
    immediate smooth panning (`map.panTo`) in
    [public/js/map.js](../public/js/map.js) on marker and container click
    events, preserving the user's current close-up zoom level (e.g. zoom 15/16).
  - Aligned visit/attempt marker clicks to pan directly to parent dashpoint
    coordinates from `window.loadedDashpoints`.
  - Added initialization focus queuing (`window.__pendingMapFocus`) in
    [public/js/controllers.js](../public/js/controllers.js) and `map.js` for
    external deep links that resolve before Google Maps finishes initialization.
  - Added route change validation in
    [public/js/controllers.js](../public/js/controllers.js)
    (`window.location.hash !== '#dashpoint?id=' + dpId`) to discard stale
    asynchronous responses and clear stale marker tracking on route exit.
  - Preserved existing behavior for external deep links (emails, shared URLs,
    profile page links), ensuring they continue to center on the target
    dashpoint and reset zoom to city-level (`10`).
- **Testing & Verification**:
  - Expanded [e2e/map_navigation.spec.js](../e2e/map_navigation.spec.js) with
    test coverage verifying both deep-link zoom level 10 and in-map marker click
    zoom preservation (at zoom 16 with gentle panning) across Chromium, iPhone
    12, and Pixel 7 (9/9 tests pass).

### 70. Cluster Renderer Google Maps API Deprecation Resolution

- Extended Google Maps API modernization in
  [public/js/map.js](../public/js/map.js) to resolve console deprecation
  warnings during marker clustering:
  - Migrated `glyph: String(count)` to modern `glyphText: String(count)` on
    `google.maps.marker.PinElement` in `customClusterRenderer`, eliminating the
    `<gmp-pin>` deprecation warning.
  - Configured `gmpClickable: true` on the cluster
    `google.maps.marker.AdvancedMarkerElement` to ensure `gmp-click` events
    dispatch correctly when clusters are clicked.
  - Implemented an instance `.addListener(eventName, handler)` method on cluster
    markers that delegates directly to
    `this.addEventListener(eventName, handler)`, satisfying the upstream
    `@googlemaps/markerclusterer` library's event registration without
    triggering Google Maps' deprecated bridge warning.
- **Testing & Verification**:
  - Confirmed 0 errors across ESLint (`npm run lint`), PHPCS
    (`composer run lint`), and PHPUnit (`composer run test`, 93/93 passing).
  - Executed Playwright E2E suite (`npx playwright test --reporter=list`),
    passing 182 tests with zero `<gmp-pin>` or `<gmp-advanced-marker>`
    deprecation warnings in the browser console.

### 71. Application Template Form Label Accessibility Modernization

- Resolved accessibility issues ("No label associated with a form field") across
  all application templates without altering third-party Google Maps internal
  controls:
  - **Explicit Label Associations**:
    - [public/templates/login.html](../public/templates/login.html): Added
      matching `for="..."` attributes across all login, registration, password
      recovery, and password reset form fields.
    - [public/templates/report.html](../public/templates/report.html): Added
      `for="dashpoint_id"`, `for="input-is-attempt"`,
      `for="input-suppress-email"`, `for="input-photos"`, and
      `for="log-textarea"`. Converted non-associable multi-input coordinate
      header `<label>` to `<span class="form-group-flex-label">` and added
      explicit `aria-label="Visit Latitude"` and `aria-label="Visit Longitude"`
      attributes to the coordinate inputs.
    - [public/templates/search.html](../public/templates/search.html): Added
      matching `for="..."` attributes across coordinate bounds inputs
      (`search-n`, `search-s`, `search-e`, `search-w`).
    - [public/templates/edit.html](../public/templates/edit.html): Added
      `for="edit_send_email"` and `for="edit-photos"`. Converted non-form
      section header `<label>PHOTOS</label>` to
      `<span class="edit-section-label">PHOTOS</span>`.
    - [public/templates/dashpoint.html](../public/templates/dashpoint.html):
      Converted `<div class="reroll-form-title">` to
      `<label for="reroll-reason-input" class="reroll-form-title">`. Converted
      non-form divider
      `<label class="dash-section-label">PREVIOUS VISITS</label>` to
      `<span class="dash-section-label">PREVIOUS VISITS</span>`.
    - [public/index.html](../public/index.html): Added
      `aria-label="Select Game Context"` to `<select id="game-selector">`.
  - **CSS Layout Preservation**:
    - [public/css/index.css](../public/css/index.css): Added `display: block;`
      to `.reroll-form-title` to prevent user-agent inline margin collapse when
      rendering as an HTML `<label>`.
- **Testing & Verification**:
  - Confirmed 0 errors across pre-commit hooks
    (`uv run pre-commit run --all-files`), including ESLint, PHPCS, PHPUnit
    (93/93 passing), Pytest, PyLint, Mypy, and Pyright.
  - Executed full Playwright E2E suite (`npx playwright test --reporter=list`),
    with all 185 tests passing cleanly across Chromium, iPhone 12, and Pixel 7
    viewports.

### 72. Playwright CI Reliability & Race Condition Hardening Post Package Upgrades

- Resolved intermittent test failures and flakiness on CI exposed under runner
  CPU contention following package upgrades:
  - **Post-Signup Page Reload Race Condition**:
    - During signup, `controllers.js` dispatches
      `setTimeout(() => window.location.reload(), 400)` to reload the SPA into
      the unverified state.
    - In [e2e/upload.spec.js](../e2e/upload.spec.js) and
      [e2e/game_loop.spec.js](../e2e/game_loop.spec.js),
      `page.waitForURL('**/#login')` resolved immediately (0ms) because the page
      was already at `/#login`. Rapid navigation to `/#home` and
      `/#report?id=GD001-AAAA` caused the scheduled `window.location.reload()`
      to fire mid-flight, resetting the form and causing `#report-feedback` to
      remain empty `""`.
    - Hardened tests to explicitly wait for `#verify-pane` to become visible via
      `expect(page.locator('#verify-pane')).toBeVisible({ timeout: 10000 })`,
      guaranteeing that the 400ms timer and page reload have settled completely
      before navigating.
  - **Photo Input Queue Accumulation**:
    - In [e2e/upload.spec.js](../e2e/upload.spec.js), back-to-back
      `setInputFiles` calls caused a race condition where the second file was
      attached before the first file had finished processing in the `change`
      listener.
    - Added an assertion for the first preview item
      (`await expect(page.locator('.photo-preview-item')).toHaveCount(1)`) prior
      to attaching the second file.
  - **Mobile Navigation Drawer Transition Settling**:
    - In [e2e/layout.spec.js](../e2e/layout.spec.js), replaced a fixed 350ms
      sleep (`waitForTimeout(350)`) with an
      `expect(...).toPass({ timeout: 5000 })` assertion block, allowing
      Playwright to poll until the 300ms CSS slide-in transition finishes and
      bounds settle within `viewport.width`.
  - **WebKit Asynchronous Download Initiation & Blob URL Revocation**:
    - In [public/js/controllers.js](../public/js/controllers.js),
      `window.URL.revokeObjectURL(downloadUrl)` was called synchronously
      immediately after `a.click()`. In WebKit (Safari engine used for iPhone 12
      testing), download navigation is dispatched asynchronously; revoking the
      blob URL in the same tick aborted the download stream.
    - Deferred `revokeObjectURL` by 1000ms using `setTimeout`.
    - Also updated `downloadPayload` to await `window.gameContextLoaded` if
      `window.currentGameContext.id` is not yet populated, and updated
      [e2e/export.spec.js](../e2e/export.spec.js) to wait for
      `#export-game-info` to contain `Exporting: Game`.
- **Testing & Verification**:
  - Pre-commit runner (`uv run pre-commit run --all-files`): 100% passed across
    all linters, type checkers, and PHPUnit.
  - Playwright E2E suite: All 185 tests passed cleanly with 0 failures and 0
    flaky retries.

### 73. Dashpoint Reroll Runtime Flags & Server Logging

- **Problem**: When triggering a dashpoint reroll on production,
  `RerollService.php` invoked `uv run` to execute
  `backend/scripts/reroll_dashpoint.py`. Because `uv run` by default
  synchronizes dependencies against `pyproject.toml` and its
  `default-groups = ["dev"]`, it detected that `mypy` was missing (as
  `uv sync --no-dev` was run during production deployment) and attempted to
  install it. Because the web server process user lacked write permissions to
  the `.venv` directory, the operation failed with
  `Permission denied (os error 13)`. Furthermore, the caught exception in
  `public/api/reroll.php` was omitted from server error logs.
- **Reroll Execution Hardening**:
  - Updated `buildRerollCommand()` in
    [backend/services/RerollService.php](../backend/services/RerollService.php)
    to append `--no-sync --no-dev` to `uv run`. This instructs `uv run` to treat
    the environment as read-only at runtime and bypass synchronization checks
    across all environments.
  - Updated
    [backend/tests/RerollServiceTest.php](../backend/tests/RerollServiceTest.php)
    to assert `--no-sync --no-dev` presence in the generated CLI command.
- **Server Error Logging**:
  - Added `error_log("Reroll API Error: " . $e->getMessage());` in the `catch`
    block of [public/api/reroll.php](../public/api/reroll.php).
  - Added
    `error_log("Reroll script execution failed (exit code {$returnCode}): " . $errMsg);`
    in `executePythonRerollScript()` in
    [backend/services/RerollService.php](../backend/services/RerollService.php).
- **Production Turnover Cron & Rollover Documentation**:
  - Updated [docs/admin_guide.md](admin_guide.md) and
    [docs/game_rollover.md](game_rollover.md) to document
    `uv run --no-sync --no-dev` for the `/etc/cron.d/geodashing-turnover` system
    cron and manual rollover execution.

### 74. Offline Draft Storage Service (Phase 1)

- **Problem**: When dashers visit high-traffic dashpoints ("mad dashes") and
  relocate to safer areas to write field narratives, mobile operating systems
  (especially iOS WebKit) frequently reload background tabs under memory
  pressure, destroying unsubmitted notes, coordinates, and camera-captured
  photos. Furthermore, photos captured via the browser's camera input are stored
  in temporary browser sandboxes and never saved to the device's native camera
  roll.
- **Architectural Implementation**:
  - Implemented [public/js/draft-storage.js](../public/js/draft-storage.js), a
    zero-dependency Vanilla JS storage service leveraging `IndexedDB`
    (`geodashing_db`, store `report_drafts`).
  - Stored binary photos as serialized `ArrayBuffer` objects to bypass WebKit's
    native blob storage disk serialization bug
    (`UnknownError: Error preparing Blob/File data`), reconstituting genuine
    `Blob` objects via a shared `hydrateRecord()` helper upon retrieval.
  - Built an in-memory session `Map` fallback with identical blob hydration
    guarantees to gracefully handle Safari Private Browsing mode and restricted
    WebViews where `window.indexedDB.open()` throws `SecurityError`.
  - Added safe concurrency handling in `getDb()` via in-flight promise caching
    (`dbOpenPromise`), automatic connection invalidation on
    `dbInstance.onclose`, and transactional commitment listening
    (`transaction.oncomplete`) for stale draft pruning (`pruneExpiredDrafts`).
  - Registered `<script src="js/draft-storage.js"></script>` in
    [public/index.html](../public/index.html) prior to `controllers.js`.
  - Declared `DraftStorage: "readonly"` under ESLint global variables in
    [eslint.config.mjs](../eslint.config.mjs).
  - Developed full automated unit and integration tests in
    [e2e/draft_storage.spec.js](../e2e/draft_storage.spec.js), verifying
    namespace initialization, blob storage/retrieval, MIME type preservation,
    in-memory fallback execution in isolated iframes, and transactional stale
    pruning.
- **Testing & Code Review**:
  - Code reviewed and approved unconditionally by the Senior Staff Code Reviewer
    subagent.
  - Pre-commit runner (`uv run pre-commit run --all-files`) passed cleanly with
    0 errors across all linters, type checkers, and test runners.
  - Playwright test suite: All 15 tests in `e2e/draft_storage.spec.js` passed
    across Chromium, iPhone 12, and Pixel 7 viewports.

### 75. Report Controller Draft Integration & Lifecycle Auto-Save (Phase 2)

- **Problem**: With the storage engine in place (`DraftStorage`), the `#report`
  route controller needed to automatically capture field logs, sync timestamps,
  coordinate locks, checkboxes, and photo attachments in real time, survive
  backgrounding when switching apps or locking mobile devices, and reliably
  restore all field data (including binary photos) when returning to the report
  page.
- **Architectural Implementation**:
  - **Serial Concurrency & Auto-Save Queue**:
    - In [public/js/controllers.js](../public/js/controllers.js), implemented
      `saveCurrentDraft()` to capture coordinates, GPS sync timestamp, GPS
      button display state, notes narrative, `is_attempt` and `suppress_email`
      checkboxes, and photo queue (files and captions).
    - Serialized async storage operations via `executeSave()` using
      `isSavingDraft` and `hasPendingSave` state flags. Any intermediate state
      changes occurring while a save is in-flight automatically queue an
      immediate follow-up write in the `finally` block, eliminating race
      conditions.
  - **Debounced Scheduling & Lifecycle Flush Hooks**:
    - Notes input is debounced by 500ms (`scheduleSave(500)`).
    - Immediate flushes (`performSave()`) execute on `#log-textarea` `blur`,
      `document.addEventListener('visibilitychange')` (when
      `document.visibilityState === 'hidden'`), and
      `window.addEventListener('pagehide')`. This ensures that locking the
      device or switching apps immediately after typing captures all keystrokes
      into persistent storage.
    - All photo queue actions (attachment, deletion, caption updates, and
      drag-and-drop reordering) and coordinate changes immediately trigger
      auto-save.
  - **Route Navigation Cleanup & Memory Management**:
    - Implemented `activeRouteCleanups` to unhook view-specific global
      listeners, cancel pending timers while flushing uncommitted draft state,
      and revoke preview object URLs (`URL.revokeObjectURL`) to prevent memory
      leaks across SPA hash transitions.
  - **Draft Hydration & Critical DOM Synchronization**:
    - On `#report` view entry, `restoreDraftIfPresent()` retrieves the draft
      from `DraftStorage`.
    - Coordinates, GPS button styling ("LOCKED (SYNCED)"), narrative notes,
      character counter, and checkboxes are pre-filled.
    - Stored photo Blobs are reconstituted into native `File` objects
      (`new File([photo.blob], ...)`), loaded into a new `DataTransfer()` queue,
      and rendered to the preview grid with custom captions.
    - **DOM Sync Guarantee**: Explicitly sets
      `inputPhotos.files = currentPhotoQueue.files`, ensuring standard
      `new FormData(reportFormEl)` submissions serialize restored photos without
      requiring user re-selection.
    - Injects a dismissible `#draft-restore-banner` with a "DISCARD DRAFT"
      button that clears pending timers, purges the draft from `DraftStorage`,
      and resets the form.
  - **Draft Disposal Safety**:
    - Drafts are deleted only upon confirmed HTTP 200 /
      `result.status === 'success'`. In cases of distance rejection (>100m for
      non-attempts), form validation failures, file size limits, or server
      errors, the draft in `DraftStorage` remains intact.
  - **UI Styling**:
    - In [public/css/index.css](../public/css/index.css), added `.btn-sm`,
      `.alert-info`, and `.draft-restore-banner` flex layout styling to
      seamlessly integrate with the responsive glassmorphic dark theme.
  - **Automated Verification**:
    - Developed [e2e/report_draft.spec.js](../e2e/report_draft.spec.js)
      verifying full reload persistence, captioned photo rehydration, DOM input
      sync, discard draft functionality, immediate blur flushes, and distance
      rejection draft preservation.
- **Testing & Code Review**:
  - Code reviewed and approved unconditionally by the Senior Staff Code Reviewer
    subagent.
  - Pre-commit runner (`uv run pre-commit run --all-files`): 100% passed across
    YAPF, PyLint, Mypy, Pyright, Pytest, ESLint, PHP CodeSniffer, and PHPUnit.
  - Playwright test suite: All 12 tests in `e2e/report_draft.spec.js` and all 15
    tests in `e2e/draft_storage.spec.js` passed across Chromium, iPhone 12, and
    Pixel 7 viewports.

### 76. Report UX Safeguards, Boot Pruning & User Guidance (Phase 3)

- **Problem**: When field players visit dashpoints and relocate before
  submitting, several usability and data loss risks remained:
  1. Accidentally tapping "SYNC LIVE GPS" after driving away from the target
     would overwrite previously captured physical coordinates with the player's
     remote position without warning.
  2. On mobile devices, accidental backdrop touches on `#app-content` outside
     the form modal would trigger SPA routing to `#home` and collapse the field
     log view.
  3. Abandoned or unsubmitted drafts would accumulate indefinitely in local
     device storage without automated expiration.
  4. Users capturing photos directly through the web form camera input were
     unaware that browser security sandboxes prevent those photos from being
     saved to the device's native camera roll.
- **Architectural Implementation**:
  - **Re-Sync Overwrite Protection**:
    - In [public/js/controllers.js](../public/js/controllers.js), updated the
      `#btn-geolocation` click listener to check if `latInput` and `lonInput`
      already contain non-empty values. If so, a confirmation dialog
      (`window.confirm`) prompts the user before calling `getCurrentPosition()`.
      Dismissing the prompt leaves existing locked coordinates and UI styling
      completely untouched.
  - **Accidental Mobile Backdrop Dismissal Protection**:
    - In [public/js/app.js](../public/js/app.js), updated the mobile backdrop
      click listener (`window.innerWidth <= 768`) on `contentDiv` to check
      `if (document.getElementById('form-report')) return;`. This prevents
      background taps from closing the field log form, requiring users to
      explicitly use the header close anchor (`&times;`) or submit button.
  - **App Boot Stale Draft Pruning**:
    - In [public/js/app.js](../public/js/app.js), hooked
      `window.DraftStorage.pruneExpiredDrafts(7)` into the `DOMContentLoaded`
      boot sequence with proper feature detection and promise error handling,
      silently pruning abandoned drafts older than 7 days.
  - **Camera Roll User Guidance**:
    - In [public/templates/report.html](../public/templates/report.html), added
      an educational tip under "ADD PHOTOS": _"Tip: For best results, take
      photos with your phone's native Camera app first, then select them here
      from your library so they stay safely in your Photos."_
  - **Automated Verification**:
    - In [e2e/report_draft.spec.js](../e2e/report_draft.spec.js), expanded the
      test suite to 21 tests covering dialog cancellation/acceptance for
      coordinate re-sync, backdrop dismissal suppression on mobile viewport
      dimensions, and photo guidance rendering.
- **Testing & Code Review**:
  - Code reviewed and approved unconditionally by the Senior Staff Code Reviewer
    subagent.
  - Pre-commit runner (`uv run pre-commit run --all-files`): 100% passed across
    all linters, type checkers, and test runners.
  - Playwright test suite: All 21 tests in `e2e/report_draft.spec.js` passed
    cleanly with 0 failures and 0 flakes across Chromium, iPhone 12, and Pixel 7
    viewports.

### 77. End-to-End Mad Dash Verification & Multi-Device Testing (Phase 4)

- **Problem**: Validate the entire end-to-end user workflow under simulated
  real-world conditions where a dasher visits a physical dashpoint, captures
  live GPS coordinates and on-site photos, leaves the area (driving to a safe
  location), experiences navigation/page reload events, restores the uncommitted
  draft with binary photos and locked coordinates, completes narrative notes,
  successfully submits the report, and has their draft purged from storage.
- **Architectural Implementation**:
  - **End-to-End Simulation**:
    - In [e2e/report_draft.spec.js](../e2e/report_draft.spec.js), implemented a
      dedicated test: _"Simulated Mad Dash: captures at point of approach,
      restores after reload, successfully submits, and cleans draft"_.
    - Dynamically generates and verifies a test dasher account in the test MySQL
      database.
    - Simulates physical arrival at target dashpoint `GD001-AAAA`, locking live
      coordinates via mocked geolocation (`40.712800`, `-74.006000`).
    - Attaches on-site photo assets, verifying thumbnail preview rendering.
    - Simulates departure to a safe parking lot by reloading the browser and
      updating the navigation context.
    - Validates full draft restoration upon re-opening `#report?id=GD001-AAAA`:
      the restore banner appears, coordinates remain intact and locked, and the
      binary photo queue is properly reconstructed in the DOM.
    - Inputs narrative field notes and submits the report.
    - Validates that the report submission succeeds (HTTP 200 / success
      feedback), the draft is purged from `DraftStorage` in IndexedDB, and
      subsequently navigating back to `#report?id=GD001-AAAA` renders a clean,
      empty form without residual draft data or banners.
- **Testing & Verification**:
  - Pre-commit runner (`uv run pre-commit run --all-files`): 100% passed across
    YAPF, PyLint, Mypy, Pyright, Pytest, ESLint, PHP CodeSniffer, and PHPUnit.
  - Playwright test runner
    (`npx playwright test e2e/report_draft.spec.js e2e/draft_storage.spec.js --reporter=list`):
    All 39 tests (15 unit/integration storage tests, 24 report controller &
    lifecycle tests) passed across Chromium, iPhone 12, and Pixel 7 viewports
    with 0 failures and 0 flakes.

### 78. Automated Google Group Subscription & Profile Management (Phase 1)

- **Problem**: Player enrollment in the `dashers@geodashing.org` Google Group
  was previously unautomated, requiring manual mailto transmission by dashers
  and direct manual management in Google Groups.
- **Architectural Implementation**:
  - **Google Workspace Directory API Integration**:
    - Implemented
      [backend/services/GoogleGroupService.php](../backend/services/GoogleGroupService.php)
      encapsulating Google Workspace Admin SDK Directory API group membership
      operations using Google Service Account credentials with Domain-Wide
      Delegation.
    - Set the service account to impersonate `tracker@geodashing.org` (assigned
      the Google Workspace Groups Admin role).
    - Designed dependency-injected constructor allowing unit tests to supply
      mock directory services without requiring live Google Cloud credentials.
    - Implemented idempotent `addMember` (treating HTTP 409 conflict as success)
      and `removeMember` (treating HTTP 404 as success).
    - Implemented `listMembers` with automatic `pageToken` pagination support
      and defensive null-safety handling.
    - Included `APP_ENV === 'testing'` bypass preventing live external API calls
      during automated integration tests.
  - **Configuration Updates**:
    - Updated [backend/config.ini.example](../backend/config.ini.example) with
      `GOOGLE_GROUP_ADMIN_USER` and `GOOGLE_GROUP_KEY` configuration variables.
  - **Unit Testing Coverage**:
    - Implemented comprehensive unit tests in
      [backend/tests/GoogleGroupServiceTest.php](../backend/tests/GoogleGroupServiceTest.php)
      covering valid/invalid emails, successful mutations, 409/404 idempotent
      handling, 500 error reporting, paginated member listings, and test bypass.
- **Testing & Verification**:
  - Pre-commit runner (`uv run pre-commit run --all-files`): 100% passed across
    all project linters and test suites (PHP CodeSniffer, PHPUnit, ESLint, YAPF,
    PyLint, Mypy, Pyright, Pytest).
  - Code reviewed and approved by the Expert Code Reviewer subagent with all
    polish suggestions reconciled.

### 79. Auto-Enrollment on Verification & Registration Default (Phase 2)

- **Problem**: Registration required manual opt-in (checkbox unchecked by
  default) and account verification prompted players to manually compose and
  send subscription emails via a mailto button.
- **Architectural Implementation**:
  - **Signup Default**:
    - Updated [public/templates/login.html](../public/templates/login.html) to
      make the `dashers@geodashing.org` subscription checkbox
      (`#signup-subscribe`) checked by default.
  - **Verification Payload & Query**:
    - Updated `AuthService::verifyEmail()` in
      [backend/services/AuthService.php](../backend/services/AuthService.php) to
      select and return `email` in the user verification payload.
    - Updated unit test expectations and assertions in
      [backend/tests/AuthServiceTest.php](../backend/tests/AuthServiceTest.php).
  - **Resilient Auto-Enrollment Hook**:
    - Updated [public/api/verify.php](../public/api/verify.php) to instantiate
      `GoogleGroupService` and automatically enroll verified players into
      `dashers@geodashing.org` if `subscribe_group` is enabled.
    - Wrapped enrollment in a `try/catch (\Throwable $e)` block logging any
      Google API errors without blocking account verification or user session
      generation.
  - **Post-Verification Confirmation UI**:
    - Updated [public/js/controllers.js](../public/js/controllers.js) to display
      a clean confirmation banner upon successful verification informing the
      player that they are enrolled on `dashers@geodashing.org`, with a direct
      link to their Player Profile to manage or unsubscribe anytime.
- **Testing & Verification**:
  - Pre-commit runner (`uv run pre-commit run --all-files`): 100% passed across
    all linters, typecheckers, and test suites.
  - Code reviewed and approved unconditionally by the Expert Code Reviewer
    subagent.

### 80. Player Profile Subscription Management UI & API (Phase 3)

- **Problem**: Players had no self-service mechanism in the application to
  inspect their current mailing list subscription status or toggle their
  subscription on and off.
- **Architectural Implementation**:
  - **Profile Settings Query & Privacy Guard**:
    - Updated `ProfileService::getProfileSettings()` in
      [backend/services/ProfileService.php](../backend/services/ProfileService.php)
      to select `subscribe_group` from the `users` table.
    - Added an ownership check verifying `$_SESSION['username']` matches the
      requested profile's username before exposing `subscribe_group` in the
      returned `user` payload, preventing exposure of subscription preferences
      when viewing other players' public profiles.
    - Updated [public/api/profile.php](../public/api/profile.php) to require
      `backend/session.php` to initialize the session context.
    - Added unit test `getProfileSettingsIncludesSubscribeGroupForSelf` and
      tearDown session cleanup in
      [backend/tests/ProfileServiceTest.php](../backend/tests/ProfileServiceTest.php).
  - **Subscription API Endpoint**:
    - Implemented [public/api/subscription.php](../public/api/subscription.php)
      accepting POST requests with a JSON body `{ "subscribe": bool }`.
    - Enforces authentication and email verification
      (`empty($_SESSION['user_id']) || empty($_SESSION['is_verified'])`), and
      relies on `backend/session.php` automatic CSRF validation on mutating HTTP
      methods.
    - Interacts with `GoogleGroupService` to add or remove the member from
      `dashers@geodashing.org`.
    - Strictly commits the database update
      (`UPDATE users SET subscribe_group = :sub WHERE id = :id`) only after the
      Google Directory API call succeeds.
    - Wrapped in resilient error handling returning appropriate HTTP status
      codes (400, 401, 404, 405, 502, 500).
  - **Frontend API & Profile Controller**:
    - Added `API.setSubscription(subscribe)` in
      [public/js/api.js](../public/js/api.js) passing authenticated headers and
      CSRF tokens.
    - Updated `#profile` controller in
      [public/js/controllers.js](../public/js/controllers.js) to render a
      Mailing List card with a status badge (`SUBSCRIBED` / `NOT SUBSCRIBED`)
      and a toggle button (`#btn-toggle-subscription`) when viewing one's own
      profile.
    - Wired click listener handling asynchronous subscription updates, visual
      loading states, and status/badge updates.
  - **CSS Styling**:
    - Added responsive styles in [public/css/index.css](../public/css/index.css)
      for `.profile-subscription-card`, `.profile-subscription-header`,
      `.profile-subscription-badge`, `.badge-subscribed`, `.badge-unsubscribed`,
      and `.subscription-feedback`.
- **Testing & Verification**:
  - Pre-commit runner (`uv run pre-commit run --all-files`): 100% passed across
    YAPF, PyLint, Mypy, Pyright, Pytest, ESLint, PHP CodeSniffer, and PHPUnit.
  - Playwright layout test runner
    (`npx playwright test e2e/layout.spec.js --reporter=list`): 6/6 tests
    passed.
  - Code reviewed and approved by the Expert Code Reviewer subagent.

### 81. Catch-up Mailing List Sync Utility Script (Phase 4)

- **Problem**: Historical verified players registered before automated
  enrollment were not present on the `dashers@geodashing.org` Google Group
  mailing list, and their database `subscribe_group` status may not have
  reflected their current membership status.
- **Architectural Implementation**:
  - **CLI Synchronization Utility**:
    - Created
      [backend/scripts/sync_mailing_list.php](../backend/scripts/sync_mailing_list.php)
      supporting `--dry-run` (default preview mode), `--execute` (live mutation
      mode), `--all-verified` (all verified players vs opted-in only), and
      `-h`/`--help`.
    - Enforced CLI-only execution guard via `php_sapi_name() === 'cli'`.
    - Integrated with `GoogleGroupService::listMembers()` with automatic email
      normalization (`strtolower(trim(...))`) and pagination to fetch current
      group membership.
    - Queried target players from MySQL and performed three-way set
      reconciliation:
      - Already enrolled players (in DB and group)
      - Pending enrollment players (in DB but missing from group)
      - External group members (in group but not in matched player list)
    - In `--execute` mode, enrolls pending players with per-user `try/catch`
      isolation, updates database `subscribe_group = 1` strictly upon successful
      enrollment, and throttles requests by 100ms (`usleep(100000)`) to respect
      Google Workspace Directory API quotas.
- **Testing & Verification**:
  - Pre-commit runner (`uv run pre-commit run --all-files`): 100% passed across
    YAPF, PyLint, Mypy, Pyright, Pytest, ESLint, PHP CodeSniffer, and PHPUnit.
  - CLI script verified via `php backend/scripts/sync_mailing_list.php --help`.
  - Code reviewed and approved unconditionally by the Expert Code Reviewer
    subagent.

### 82. PHPUnit Test Double Root-Cause Refactoring (Stubs vs. Mocks)

- **Problem**: Fourteen PHPUnit test suites in `backend/tests/` previously used
  class-level `#[AllowMockObjectsWithoutExpectations]` attributes to suppress
  PHPUnit notices triggered when test doubles created via `createMock()` or
  `getMockBuilder()->getMock()` were used strictly for return-value stubbing
  without `.expects()` call verification.
- **Architectural Implementation**:
  - Removed all `#[AllowMockObjectsWithoutExpectations]` attributes and imports
    across all 14 test suites
    ([backend/tests/AuthServiceTest.php](../backend/tests/AuthServiceTest.php),
    [backend/tests/DashpointServiceTest.php](../backend/tests/DashpointServiceTest.php),
    [backend/tests/EditServiceTest.php](../backend/tests/EditServiceTest.php),
    [backend/tests/GameServiceTest.php](../backend/tests/GameServiceTest.php),
    [backend/tests/GeoContextServiceTest.php](../backend/tests/GeoContextServiceTest.php),
    [backend/tests/LeaderboardServiceTest.php](../backend/tests/LeaderboardServiceTest.php),
    [backend/tests/MediaServiceTest.php](../backend/tests/MediaServiceTest.php),
    [backend/tests/ProfileServiceTest.php](../backend/tests/ProfileServiceTest.php),
    [backend/tests/ReportServiceTest.php](../backend/tests/ReportServiceTest.php),
    [backend/tests/RerollServiceTest.php](../backend/tests/RerollServiceTest.php),
    [backend/tests/SearchServiceTest.php](../backend/tests/SearchServiceTest.php),
    [backend/tests/SitemapServiceTest.php](../backend/tests/SitemapServiceTest.php),
    [backend/tests/SummaryServiceTest.php](../backend/tests/SummaryServiceTest.php),
    and
    [backend/tests/TagServiceTest.php](../backend/tests/TagServiceTest.php)).
  - Replaced unasserted `createMock()` and `getMockBuilder()->getMock()` calls
    with `createStub()` and `getStubBuilder()->getStub()`, reserving
    `createMock()` strictly for test doubles with explicit `.expects(...)`
    invocation assertions.
  - Added explicit `$this->never()` expectations on guard-clause tests where
    appropriate (such as early validation failures in `AuthServiceTest`,
    `EditServiceTest`, `MediaServiceTest`, and `ReportServiceTest`).
- **Testing & Verification**:
  - Verified zero PHPUnit notices across all 107 tests (`./vendor/bin/phpunit`
    with `--display-notices --display-phpunit-notices --fail-on-notice`).
  - Pre-commit runner (`uv run pre-commit run --all-files`): 100% passed across
    all configured linters, type checkers, and test suites.

### 83. PHP 8.5 Runtime, CI, and Dependency Upgrade

- **Problem**: Following the production server upgrade to Ubuntu 26.04.1 LTS
  (which upgraded the PHP runtime to `8.5.4`), CI workflows, the E2E Apache
  container, project documentation, and Composer dependencies remained pinned to
  PHP `8.3` / PHPUnit `12.5` / Symfony Mime `7.4`, and several PHP 8.5
  deprecated function calls (`imagedestroy()`, `curl_close()`,
  `ReflectionMethod::setAccessible()`, `ReflectionProperty::setAccessible()`)
  triggered runtime deprecation notices.
- **Architectural Implementation**:
  - **PHP 8.5 Deprecation Remediation**:
    - Removed deprecated `imagedestroy()` calls in
      [backend/services/MediaService.php](../backend/services/MediaService.php)
      and
      [backend/tests/MediaServiceTest.php](../backend/tests/MediaServiceTest.php)
      (`GdImage` objects are automatically freed when going out of scope since
      PHP 8.0).
    - Removed deprecated `curl_close()` call in
      [backend/services/GeoContextService.php](../backend/services/GeoContextService.php)
      (`CurlHandle` objects are automatically closed when going out of scope
      since PHP 8.0).
    - Removed deprecated `ReflectionMethod::setAccessible()` and
      `ReflectionProperty::setAccessible()` calls in
      [backend/scripts/catchup_emails.php](../backend/scripts/catchup_emails.php),
      [backend/scripts/recreate_thumbnails.php](../backend/scripts/recreate_thumbnails.php),
      and
      [backend/tests/GeoContextServiceTest.php](../backend/tests/GeoContextServiceTest.php)
      (no-op since PHP 8.1).
  - **CI & E2E Container Upgrade**:
    - Upgraded `shivammathur/setup-php@v2` from `php-version: '8.3'` to
      `php-version: '8.5'` in
      [.github/workflows/ci-verification.yml](../.github/workflows/ci-verification.yml)
      and [.github/workflows/ci-e2e.yml](../.github/workflows/ci-e2e.yml).
    - Upgraded E2E container base image from `FROM php:8.3-apache` to
      `FROM php:8.5-apache` in [e2e/Dockerfile](../e2e/Dockerfile) and updated
      the comment in [e2e/docker-compose.yml](../e2e/docker-compose.yml).
  - **Composer & PHPUnit Upgrade**:
    - Updated [composer.json](../composer.json) and
      [composer.lock](../composer.lock) to require `"php": "^8.5"` and upgraded
      `"phpunit/phpunit": "^13.4"`, `"symfony/mime": "^8.1"`,
      `"google/cloud-storage": "^2.6"`, and `"google/apiclient": "^2.20"`.
    - Hardened `lint:syntax` in [composer.json](../composer.json) to check
      `backend/`, `public/api/`, and `e2e/` without masking non-zero exit codes.
    - Updated [phpunit.xml](../phpunit.xml) schema to `13.4` and enabled
      `failOnDeprecation="true"` and `failOnNotice="true"`.
  - **Documentation Synchronization**:
    - Updated target PHP version references to `8.5` in
      [docs/admin_guide.md](admin_guide.md) and
      [docs/project_context.md](project_context.md).
- **Testing & Verification**:
  - Verified PHPUnit 13.4 execution with zero deprecations and zero notices
    across all 107 tests (`composer run test`).
  - Pre-commit runner (`uv run pre-commit run --all-files`): 100% passed across
    all configured linters, type checkers, and test suites.

### 84. Gemini 4 Argon Evaluation and Adoption

- Evaluated Google GenAI's `gemini-4-argon` model on the end-to-end benchmark
  evaluation suite
  ([test_summary_evaluation.py](../backend/tests/test_summary_evaluation.py))
  across 4 historical game datasets
  ([summary_examples](../data/summary_examples/)).
- Confirmed 100% test pass rate with perfect 5/5 scores across all evaluation
  metrics (Tone, Accuracy, and Narrative Quality) as evaluated by LLM-as-a-Judge
  (`gemini-3.8-flash`), and full compliance with deterministic HTML rules
  (semantic tags, self-closing void tags, absolute SPA links, and
  thumbnail-wrapped photos).
- Upgraded the default AI summarizer model reference to `gemini-4-argon` across
  configurations ([config.ini.example](../backend/config.ini.example)), unit
  test configurations
  ([test_generate_summary.py](../backend/tests/test_generate_summary.py)),
  fallback judge settings in the evaluation suite
  ([test_summary_evaluation.py](../backend/tests/test_summary_evaluation.py)),
  and administrative documentation ([admin_guide.md](admin_guide.md),
  [gemini_model_evaluation.md](gemini_model_evaluation.md)).

### 85. Gemini 3+ Codebase Simplification and Consolidation

- Simplified Gemini Interactions API configuration and invocation logic under
  the baseline guarantee that only Gemini 3+ and Gemini 4+ models are used:
  - Updated `configure_environment()` in
    [generate_summary.py](../backend/scripts/generate_summary.py) to default
    `thinking_level` to `"medium"` (normalized to lowercase) and load
    `eval_model` (defaulting to `"gemini-4-argon"`), eliminating redundant
    `config.ini` parsing in
    [test_summary_evaluation.py](../backend/tests/test_summary_evaluation.py).
  - Removed the `GenerationConfigDict` wrapper and conditional `thinking_level`
    branching across `_generate_summary()` in
    [generate_summary.py](../backend/scripts/generate_summary.py) and
    `evaluate_summary_quality()` in
    [test_summary_evaluation.py](../backend/tests/test_summary_evaluation.py),
    passing `generation_config={"thinking_level": ...}` and single-modality
    `response_format` dicts directly.
  - Extracted a shared `cleanup_upload_context()` helper in
    [generate_summary.py](../backend/scripts/generate_summary.py) and reused it
    in
    [test_summary_evaluation.py](../backend/tests/test_summary_evaluation.py),
    removing the duplicate file/upload teardown code and eliminating the
    `# pylint: disable=duplicate-code` suppression.
  - Consolidated unit test cases in
    [test_generate_summary.py](../backend/tests/test_generate_summary.py).

### 86. Codebase-Wide Style, Type Safety, and Standards Remediation

- Conducted a comprehensive four-phase audit and remediation across Python, PHP,
  JavaScript/HTML/CSS, Markdown, pre-commit hooks, and GitHub Actions CI
  workflows:
  - **Phase 1 (Python & Gemini API Standards)**:
    - Promoted tested internal functions in
      [game_utils.py](../backend/scripts/game_utils.py) and
      [generate_summary.py](../backend/scripts/generate_summary.py) to public
      functions and eliminated all inline `# pylint: disable` suppressions
      across `backend/`.
    - Enforced strict type annotations on all functions and empty collection
      variables, added Google-style docstrings across all modules and test
      methods, and added `autospec=True` to standard `unittest.mock.patch` calls
      in [test_game_utils.py](../backend/tests/test_game_utils.py).
    - Wrapped `EvaluationResult.model_validate_json()` in
      [test_summary_evaluation.py](../backend/tests/test_summary_evaluation.py)
      with `try...except (pydantic.ValidationError, json.JSONDecodeError)`,
      added `GEMINI_EVAL_MODEL` to
      [config.ini.example](../backend/config.ini.example), and hardened
      database/file I/O error handling across `backend/scripts/*.py`.
  - **Phase 2 (PHP 8.5, SQL/Spatial, & GCS Fake Standards)**:
    - Moved [MailerTraitTest.php](../backend/tests/MailerTraitTest.php) to
      `backend/tests/` (`namespace App\Tests;`) and moved `"App\\Tests\\"` to
      `autoload-dev` in [composer.json](../composer.json).
    - Added `declare(strict_types=1);` to
      [catchup_emails.php](../backend/scripts/catchup_emails.php) and
      [router.php](../e2e/router.php), removed `warning-severity=0` from
      [phpcs.xml](../phpcs.xml), expanded `composer run lint` to cover
      `backend/ public/api/ e2e/router.php`, and added missing native types,
      `#[\Override]` attributes, and PHPDoc blocks across all services and
      tests.
    - Replaced SQL variable interpolation with bound parameters in
      [ReportService.php](../backend/services/ReportService.php) and
      [GeoContextService.php](../backend/services/GeoContextService.php),
      updated [SearchService.php](../backend/services/SearchService.php) and
      [SearchServiceTest.php](../backend/tests/SearchServiceTest.php) to
      construct `POLYGON` WKT in `Lng Lat` order with
      `ST_GeomFromText(:poly, 4326, 'axis-order=long-lat')`, and eliminated all
      26 `@` error-suppression operators using explicit file checks and scoped
      warning handlers.
  - **Phase 3 (JavaScript, HTML/CSS Frontend, & E2E Standards)**:
    - Added `eslint-plugin-jsdoc`, `prettier`, and `markdownlint-cli2` to
      [package.json](../package.json), updated
      [eslint.config.mjs](../eslint.config.mjs) with Google JS semantic and
      JSDoc rules, and formatted all JS/E2E files with Prettier (2-space indent,
      80-character line limit, single quotes).
    - Added `@fileoverview` and JSDoc blocks across `public/js/*.js` and
      `e2e/*.js`, refactored all `.style.*` mutations and `.onclick` handlers in
      [app.js](../public/js/app.js), [map.js](../public/js/map.js), and
      [controllers.js](../public/js/controllers.js) to semantic CSS classes in
      [index.css](../public/css/index.css) and `addEventListener`, and updated
      summary example images in
      [game_1_output.html](../data/summary_examples/game_1_output.html) and
      [game_3_output.html](../data/summary_examples/game_3_output.html) to
      reference `_thumb.jpg` thumbnails.
  - **Phase 4 (Markdown, Pre-Commit Hooks, & CI Workflows)**:
    - Tracked [.prettierrc](../.prettierrc) and
      [.markdownlint.json](../.markdownlint.json) directly in version control,
      normalized all relative links and portable paths across documentation,
      formatted all Markdown files to 80 characters with Prettier, and
      synchronized [.pre-commit-config.yaml](../.pre-commit-config.yaml) and
      [.github/workflows/ci-e2e.yml](../.github/workflows/ci-e2e.yml).

### 87. Google Cloud Asset Audit & Terraform Infrastructure Management

- Audited all existing Google Cloud infrastructure assets for project
  `geodashing-v2` (project number `927002408097`). Identified active assets
  including Cloud Storage media bucket `geodashing-v2-blobs` in `US-EAST1`
  (Autoclass enabled, UBLA enabled, 7-day soft delete), public viewer and
  uploader service account IAM bindings, custom service account
  `geodashing-uploader@geodashing-v2.iam.gserviceaccount.com` with project-level
  `roles/aiplatform.user` binding, and three Google API keys
  (`Backend processing` for Gemini, `Backend API Key` for Maps
  geocoding/timezone/elevation restricted by host IP, and `UI API Key` for
  client Maps UI restricted by HTTP referrers).
- Created a flat Terraform root configuration within `terraform/` complying with
  strict scope constriction and anti-abstraction directives:
  - [versions.tf](../terraform/versions.tf): Pinned Terraform `>= 1.7.0` and
    Google provider `~> 6.0`, configured with remote state storage in GCS bucket
    `geodashing-v2-tfstate` under prefix `terraform/state`.
  - [providers.tf](../terraform/providers.tf): Standard provider block scoped to
    project and region variables with user project and billing overrides.
  - [variables.tf](../terraform/variables.tf) and
    [outputs.tf](../terraform/outputs.tf): Typed input variables and resource
    output attributes.
  - [main.tf](../terraform/main.tf): Explicit non-abstracted resource
    definitions with deletion safeguards (`prevent_destroy = true` and
    `force_destroy = false` on storage bucket) and non-authoritative IAM
    bindings.
  - [imports.tf](../terraform/imports.tf): Declarative Terraform 1.5+ `import`
    blocks mapping all existing GCP resources to prevent destructive recreation.
  - [terraform.tfvars.example](../terraform/terraform.tfvars.example): Sample
    input variables file.
- Updated [.gitignore](../.gitignore) to exclude Terraform runtime directories
  (`.terraform/`), state files (`*.tfstate`), and secret variables while
  explicitly tracking [.terraform.lock.hcl](../terraform/.terraform.lock.hcl).
- Verified configuration using `terraform fmt`, `terraform init -backend=false`,
  `terraform validate`, and the unified `pre-commit` verification suite.

### 88. Multi-Stop Google Maps Route Export by Private Mark (Issue #132)

- Implemented client-side multi-stop Google Maps route generation
  (`https://www.google.com/maps/dir/?api=1&...`) inside the `#search` (Export
  Game Data) view, allowing authenticated players with private tagging enabled
  to generate driving routes for dashpoints tagged with specific marks
  (`⭐ Blue Star`, `♦️ Purple Diamond`, `▲ Deep Orange Triangle`,
  `■ Magenta Square`, or `ANY` mark).
- **Spatial Coordinates Enrichment**:
  - Extended [TagService.php](../backend/services/TagService.php)
    (`getTagsForUserAndGame` and `assertDashpointModifiable`) to fetch
    `ST_Latitude(d.location) AS lat, ST_Longitude(d.location) AS lon` per MySQL
    8.4 SRID 4326 directives with canonical `(float)` casting and ETag cache
    invalidation.
  - Updated [api.js](../public/js/api.js) and
    [controllers.js](../public/js/controllers.js) (`#dashpoint`) to preserve
    numeric `lat` and `lon` in client tag caches and across peer tab broadcasts.
  - Verified with comprehensive PHPUnit tests in
    [TagServiceTest.php](../backend/tests/TagServiceTest.php).
- **Route Optimization & Client UI**:
  - Because Google Maps URLs visit waypoints strictly in the sequence passed in
    the URL, implemented a free client-side Nearest-Neighbor (Haversine) greedy
    sequencing algorithm in [controllers.js](../public/js/controllers.js)
    starting from either `Current GPS` or the `1st Marked Point`.
  - Capped routes at the Google Maps URL limit of 10 stops (1 destination + up
    to 9 intermediate waypoints), displaying an inline warning banner when more
    than 10 marked points match.
  - Added responsive UI in [search.html](../public/templates/search.html) and
    [index.css](../public/css/index.css) featuring a 2-column desktop grid
    collapsing to a single-column mobile stack (`@media (max-width: 768px)`),
    44px touch swatches, `<select id="route-origin-select">` origin selector,
    and ordered stop list (`1 (A). GD...` through `10 (J). GD...`).
  - Added comprehensive Playwright E2E coverage in
    [export.spec.js](../e2e/export.spec.js).

### 89. Grid-Based Dashpoint Generation (Issue #142)

- Implemented an optional, grid-based dashpoint generation algorithm in
  [generate_game.py](../backend/scripts/generate_game.py) inspired by Scout's
  original 2005 algorithm, selectable via `--algorithm {random,grid}` (default:
  `random`) and `--grid-size <km>` (default: `60.05` km, matching the
  $0.54^\circ$ / $37.31$-mile cells of the 2005 script).
- Tiled the globe from $-90^\circ$ to $+90^\circ$ into staggered latitude bands
  of spherical trapezoids (`LatitudeBand`) of approximately `--grid-size` km
  with a random latitude origin shift and independent per-band random longitude
  origin shifts.
- Implemented a Two-Pass Point Dart sampling pipeline with non-cascading
  cardinal water redistribution:
  - **Pass 1**: Samples 1 random candidate coordinate per cell globally and
    evaluates dry land via `SpatialFilter.filter_valid_indices()`.
  - **Pass 2**: For cells whose Pass 1 candidate landed in water, throws 1
    additional bonus dart into each of its 4 cardinal neighbor cells (North,
    South, East, West) and keeps those landing on dry land (strictly 1-hop,
    non-cascading), giving coastal regions roughly 2x point density on land.
- Enforced a **12 km minimum neighbor distance** check across all accepted
  dashpoints using an in-memory 3D unit-sphere Cartesian spatial hash grid
  (`SphereNeighborGrid`), avoiding polar and antimeridian singularities. If a
  dry-land candidate collides within 12 km of an existing point, the generator
  retries up to 50 attempts (`MAX_CELL_ATTEMPTS = 50`) inside that cell before
  giving up on that slot.
- Added comprehensive unit test coverage in
  [test_generate_game.py](../backend/tests/test_generate_game.py) covering grid
  construction, boundary coverage, cardinal neighbor wrap-around, antimeridian
  and polar distance checks, two-pass execution, and CLI routing.
- Documented operational procedures and CLI arguments in
  [admin_guide.md](admin_guide.md) and [game_rollover.md](game_rollover.md).
- Verified that all Python unit tests, linters (Pylint 10.00/10 with zero
  suppressions), and type checkers (Mypy, Pyright) pass with zero errors.

### 90. Supplemental Natural Earth 1:10m Lake Exclusions (Issue #143)

- Integrated Natural Earth's 1:10m regional lake and reservoir supplemental
  datasets (`ne_10m_lakes_australia.zip`, `ne_10m_lakes_europe.zip`, and
  `ne_10m_lakes_north_america.zip`) into the spatial filter engine
  [generate_game.py](../backend/scripts/generate_game.py).
- Added `LAKE_SUPPLEMENT_FILENAMES` and the public helper
  `resolve_lake_zip_paths` to automatically expand references to
  `ne_10m_lakes.zip` to include all sibling supplemental lake archives in the
  same directory while preserving single custom paths.
- Updated `_load_and_project_geometries` to load and project all resolved lake
  datasets to EPSG:6933, uniting all lake geometries into a single
  `GeoDataFrame` for spatial indexing and point-in-polygon filtering. This
  automatically benefits `generate_game.py` (both `random` and `grid`),
  `game_utils.py` (`--rollover`), and `reroll_dashpoint.py` (and the web UI
  `RerollService.php`) without requiring CLI argument changes.
- Added comprehensive unit tests in
  [test_generate_game.py](../backend/tests/test_generate_game.py) testing path
  expansion and multi-supplement lake exclusion.
- Documented download commands and storage instructions in
  [README.md](../data/README.md) and [admin_guide.md](admin_guide.md).
- Verified that all Python unit tests, linters (Pylint 10.00/10 with zero
  suppressions), and type checkers pass with zero errors.

### 91. Road-Proximity Dashpoint Generation Algorithm (`--algorithm road-proximity`)

- Implemented an alternate dashpoint generation algorithm
  (`--algorithm road-proximity`) on branch `feat/new-road-algo` combining the
  staggered spherical trapezoid grid decomposition and water-only cardinal
  neighbor bonus logic of `--algorithm grid` with OpenStreetMap drivable road
  network proximity ($\le 50\text{ m}$).
- Built dedicated road dataset pipeline and spatial primitives in
  [prepare_roads.py](../backend/scripts/prepare_roads.py):
  - OpenStreetMap road filtering (`filter_drivable_roads`) retaining public
    drivable highways (`primary`, `secondary`, `tertiary`, `unclassified`,
    `residential`, and links) while excluding non-public access (`private`,
    `no`, `customers`, `military`, `permit`, `agricultural`, `forestry`).
  - Streaming GeoPackage export (`export_roads_geopackage`) with spatial R-tree
    indexing and OSM PBF compilation (`process_osm_pbf_to_gpkg`) via `osmium`
    and `ogr2ogr`.
  - Resumable 128 MiB chunked GCS upload/download utilities
    (`upload_roads_to_gcs`, `download_roads_from_gcs`, `resolve_roads_gpkg`)
    with Application Default Credentials (ADC) fallback, plus 7-day GCS caching
    (`cache/planet-latest.osm.pbf`) and multi-connection `aria2c` mirror
    downloads (`fetch_or_cache_planet_pbf`, `--download-planet-osm`) with US
    East/Central mirror priority (`ftpmirror.your.org`) and strict completeness
    verification (`Content-Length` match, `.aria2` absence, and
    `osmium fileinfo` validation).
  - Cell bounding box splitting at poles and antimeridian (`get_cell_bboxes`),
    dry-land vs. water-only cell classification (`classify_grid_cells`), and
    road candidate sampling (`sample_cell_road_candidates`) with
    `shapely.clip_by_rect` and latitude-cosine metric weighting.
- Provisioned dedicated Cloud Storage bucket `geodashing-v2-map-data` (including
  a 7-day lifecycle deletion rule for `cache/` objects), enabled required GCP
  APIs (`compute.googleapis.com`, `batch.googleapis.com`,
  `logging.googleapis.com`, `monitoring.googleapis.com`,
  `storage.googleapis.com`), granted Cloud Batch IAM roles
  (`roles/batch.agentReporter`, `roles/logging.logWriter`,
  `roles/monitoring.metricWriter`), and configured Cloud Batch job spec
  [batch_prepare_roads.json](../backend/scripts/batch_prepare_roads.json) and
  [submit_roads_batch_job.sh](../backend/scripts/submit_roads_batch_job.sh) in
  Terraform (`terraform/main.tf`, `terraform/outputs.tf`) for compiling global
  `planet-latest.osm.pbf` into `world_drivable_roads.gpkg` on a `SPOT`
  `n2d-highmem-8` (8 vCPU, 64 GiB RAM, 250 GB `pd-ssd`) instance with a 45 GB
  in-memory GDAL node cache (`OSM_MAX_TMPFILE_SIZE=45000`), sector delta
  compression (`OSM_COMPRESS_NODES=YES`), 10 GiB SQLite cache
  (`OGR_SQLITE_CACHE=10240`), and 64 KB SQLite page size
  (`OGR_SQLITE_PRAGMA=page_size=65536`) so the global road node index remains in
  `/vsimem/` RAM without spilling to disk (using a hermetic local GCS code
  bundle upload, strict POSIX `/bin/sh` syntax, direct `/usr/local/bin` tool
  installation, `aria2c` multi-source downloads, 7-day GCS planet PBF caching,
  and immediate post-`osmium` local PBF deletion via `--delete-input`).
- Integrated road-proximity generation in
  [generate_game.py](../backend/scripts/generate_game.py) with two-pass
  placement:
  - Pass 1: Samples 1 candidate point within 50m of a road across all dry-land
    grid cells in randomized order.
  - Pass 2: For water-only cells (0% dry land), attempts 1 bonus road dart in
    each cardinal neighbor cell containing dry land (non-cascading).
  - Enforces minimum 12 km unit-sphere chord spacing via `SphereNeighborGrid`
    with up to 50 replacement retries per cell.
- Standardized host road dataset synchronization on direct `gcloud storage cp`
  downloads
  (`gcloud storage cp gs://geodashing-v2-map-data/world_drivable_roads.gpkg data/world_drivable_roads.gpkg`)
  and removed the `--download-gcs` CLI option from
  [prepare_roads.py](../backend/scripts/prepare_roads.py).
- Enforced a 6-month dataset freshness gate
  (`ROADS_GPKG_MAX_AGE_S = 180 * 24 * 3600`) in `resolve_roads_gpkg`
  ([prepare_roads.py](../backend/scripts/prepare_roads.py)), surfacing
  actionable error messages pointing administrators to
  [README.md](../data/README.md) to download or refresh the dataset if the local
  GeoPackage is missing, empty, or older than 180 days.
- Added comprehensive unit tests in
  [test_prepare_roads.py](../backend/tests/test_prepare_roads.py) (20 tests
  including POSIX `/bin/sh` validation, ShellCheck analysis, bundle packaging
  simulation, 7-day GCS cache hit/miss/expiration, incomplete download
  rejection, fresh/stale road dataset validation, and CLI option validation) and
  [test_generate_game.py](../backend/tests/test_generate_game.py) (20 tests).
- Documented CLI arguments and dataset instructions in
  [README.md](../data/README.md) and [admin_guide.md](admin_guide.md).
- Verified that all Python unit tests, linters (Pylint 10.00/10 with zero
  suppressions), and type checkers (Mypy, Pyright) pass with zero errors.
- Merged branch `feat/new-road-algo` into `main`, introducing
  `--algorithm road-proximity` as an opt-in game generation strategy while
  preserving the default `random` algorithm across all operations.

### 92. Permanent Enablement of Private Dashpoint Tagging

- Permanently enabled the private dashpoint tagging feature (`tags`) across the
  entire application, removing the feature flag gating and allowlist logic:
  - **Backend Simplification**:
    - Reduced [TagService.php](../backend/services/TagService.php) to a pure
      PDO-backed domain service (`__construct(PDO $db)`), eliminating `$config`
      parsing, `TAGS_ENABLED` / `TAGS_ALLOWLIST` environment variable checks,
      and the `isFeatureEnabledForUser(?string $username)` method.
    - Updated [public/api/auth.php](../public/api/auth.php) to remove the
      `TagService` instantiation, check, and `tags_enabled` property from the
      JSON session response.
    - Simplified [public/api/user_tags.php](../public/api/user_tags.php) by
      removing the HTTP 403 feature flag guard, relying strictly on standard
      session authentication (`$_SESSION['user_id']`).
  - **Frontend Integration**:
    - Simplified `#dashpoint` tag controls in
      [public/js/controllers.js](../public/js/controllers.js) to check
      `res.status === 'success'` directly upon session check.
    - Simplified `enforceTagsAccess()` in the Multi-Stop Route Planner
      ([public/js/controllers.js](../public/js/controllers.js)) to verify active
      authenticated session status without checking `tags_enabled`.
    - Simplified `loadUserTagsForGame` in
      [public/js/map.js](../public/js/map.js) to trigger tag loading for all
      authenticated users.
  - **Configuration & CI Parity**:
    - Removed the `[tags]` section from
      [backend/config.ini.example](../backend/config.ini.example).
    - Removed the `[tags]` block from
      [.github/workflows/ci-e2e.yml](../.github/workflows/ci-e2e.yml).
  - **Test Suite Updates**:
    - Removed the 4 feature-flag unit tests and environment teardown in
      [backend/tests/TagServiceTest.php](../backend/tests/TagServiceTest.php)
      and simplified remaining test instantiations to
      `new TagService($this->pdoMock)`.
    - Removed the allowlist gating test from
      [e2e/tagging.spec.js](../e2e/tagging.spec.js) while maintaining full
      unauthenticated guest access protection and cross-device sync tests.
  - **Verification**: All 103 PHPUnit tests, all 45 Playwright E2E tests, and
    the complete pre-commit runner passed with zero errors.
- **Container-Based Cloud Batch Architecture for Road Dataset Preparation**:
  - **Infrastructure (`terraform/main.tf`, `terraform/outputs.tf`)**:
    - Enabled `artifactregistry.googleapis.com` and
      `containerfilesystem.googleapis.com` (Image Streaming).
    - Provisioned regional Docker repository
      `google_artifact_registry_repository.batch`
      (`us-east1-docker.pkg.dev/geodashing-v2/batch`) with automated version
      pruning (keeping 3 most recent tags, deleting older layers after 7 days).
    - Granted `roles/artifactregistry.reader` on the batch repository to
      `serviceAccount:geodashing-uploader@geodashing-v2.iam.gserviceaccount.com`.
    - Exported `batch_artifact_registry_url` in `terraform/outputs.tf`.
  - **Container Definition & Context Isolation**:
    - Created
      [Dockerfile.prepare_roads](../backend/scripts/Dockerfile.prepare_roads)
      based on `ghcr.io/astral-sh/uv:python3.14-bookworm-slim` with system
      dependencies (`aria2`, `osmium-tool`, `gdal-bin`, `ca-certificates`,
      `curl`), immutable dependencies via
      `uv sync --frozen --no-dev --no-install-project`, unbuffered execution
      (`ENV PYTHONUNBUFFERED=1`), and entrypoint running
      `python -m backend.scripts.prepare_roads`.
    - Created
      [Dockerfile.prepare_roads.dockerignore](../backend/scripts/Dockerfile.prepare_roads.dockerignore)
      with default-deny `*` and strict allowlisting of the 6 required project
      files to prevent large datasets (`data/`), `.venv/`, or credentials from
      entering build context.
  - **Cloud Batch Job Configuration
    (`backend/scripts/batch_prepare_roads.json`)**:
    - Migrated from `script` runnable on `batch-debian` to `container` runnable
      on `batch-cos` with `enableImageStreaming: true`.
    - Removed 250 GB `pd-ssd` boot disk override, keeping the default 30 GB
      `batch-cos` boot disk, and attached 1 x 375 GiB `local-ssd` scratch disk
      mounted at `/mnt/disks/scratch` (`rw`, `async`) for peak ~120 GB PBF,
      SQLite, and GPKG intermediate processing.
    - Configured `maxRetryCount: 3` with `lifecyclePolicies` (`RETRY_TASK` on
      Cloud Batch exit code `50001` for Spot VM preemption), ensuring
      application bugs or crashes fail fast without unwanted retries.
  - **Submission Wrapper (`backend/scripts/submit_roads_batch_job.sh`)**:
    - Replaced GCS tarball packaging with clean staging into a temporary
      context, Artifact Registry Docker credential configuration,
      `docker build`, `docker push`, and `gcloud batch jobs submit`.
    - Added `--force` argument parsing to dynamically inject `"--force"` into
      the container commands array within
      `${BUILD_CTX}/batch_prepare_roads.json` without modifying tracked
      repository configuration.
- **Spot VM Preemption Checkpointing & Validation (`prepare_roads.py`)**:
  - Implemented multi-stage GCS checkpointing to prevent repeated work across
    Spot VM preemptions (`exitCode 50001`):
    - **Stage 0 (Early Exit)**: Checks if `world_drivable_roads.gpkg` in GCS is
      already fresh ($\le 7$ days old) and exits immediately with code `0`.
    - **Stage 1 (Filtered PBF Cache)**: Checks for fresh, verified
      `cache/filtered_roads.osm.pbf` in GCS. On a cache hit, bypasses the raw 84
      GB planet PBF download and `osmium tags-filter` step completely, streaming
      directly into `ogr2ogr`.
    - **Stage 2 (Atomic Filtering & Checkpoint Upload)**: When filtering
      locally, writes to `filtered_roads.osm.pbf.part`, validates header
      integrity via `osmium fileinfo`, atomically renames to
      `filtered_roads.osm.pbf`, deletes the raw input PBF to free Local SSD
      space, and uploads the filtered checkpoint to
      `cache/filtered_roads.osm.pbf` in GCS before starting `ogr2ogr`.
    - **Integrity Validation**: Enforces exact byte-size verification against
      GCS metadata and PBF structural checks via `osmium fileinfo` on all PBF
      downloads, falling back cleanly to upstream mirrors if corruption occurs.
    - **`--force` Override**: Added `--force` flag across `prepare_roads.py` and
      `submit_roads_batch_job.sh` to bypass GCS freshness and cache checks on
      demand.
- **Road-Proximity Modular Refactoring & Pylint Architecture Compliance**:
  - Decoupled road-proximity sampling and placement primitives from
    `backend/scripts/prepare_roads.py` into a dedicated module
    `backend/scripts/road_proximity.py` and corresponding test suite
    `backend/tests/test_road_proximity.py`.
  - Moved `LatitudeBand`, `SpatialFilterProtocol`, `NeighborGridProtocol`,
    `RoadPlacementContext`, `get_roads_total_bounds`, `_clip_geometry_lines`,
    `query_clipped_roads_in_bboxes`, `sample_length_weighted_line_point`,
    `generate_polar_road_offset`, `_bbox_intersects`,
    `sample_cell_road_candidates`, `get_cell_bboxes`,
    `_build_cell_bounding_boxes`, `classify_grid_cells`,
    `find_valid_road_cell_point`, and `place_shuffled_road_cells` into
    `backend/scripts/road_proximity.py`.
  - Re-exported `LatitudeBand`, `get_cell_bboxes`, and `classify_grid_cells` in
    `backend/scripts/generate_game.py` for backward compatibility.
  - Reduced internal helper parameter counts across `prepare_roads.py` to $\le
    5$ arguments (`_filter_and_cache_pbf_roads`, `process_osm_pbf_to_gpkg`, and
    `_compile_roads_dataset`) using path equality detection
    (`is_prefiltered = os.path.abspath(input_pbf) == os.path.abspath(filtered_pbf)`).
  - Reduced `backend/scripts/prepare_roads.py` from 1,148 to 780 lines and
    `backend/tests/test_prepare_roads.py` from 1,087 to 894 lines, allowing the
    temporary `[tool.pylint.design]` overrides (`max-module-lines = 1500`,
    `max-args = 6`) in `pyproject.toml` to be permanently removed while strictly
    satisfying default Pylint design thresholds.
- **OpenStreetMap Water & Coastline Dataset Pipeline (`world_osm_water.gpkg`)**:
  - Implemented `backend/scripts/prepare_water.py` to extract global water
    polygons (`natural=water`, `waterway=riverbank`, `landuse=reservoir,basin`,
    and inundated `natural=wetland` like tidal flats and swamps) and
    pre-assembled OpenStreetMap coastline polygons
    (`land-polygons-split-4326.zip`) into an R-tree indexed two-layer GeoPackage
    (`data/world_osm_water.gpkg`).
  - Added build-time geometry vertex simplification (`-simplify 0.00005`,
    $\approx 5.5\text{ m}$) during `ogr2ogr` extraction and selective runtime
    geometry preparation (`shapely.prepare` applied only to features $\ge 250$
    vertices via vectorized `shapely.get_num_coordinates`), cutting memory
    footprint and avoiding GEOS heap overhead on production web/cron instances
    during game rollover.
  - Decoupled `subdivide_geometry` (short-circuiting already split features),
    `resolve_lake_zip_paths`, `load_and_project_geometries`, `SpatialFilter`,
    and `build_spatial_filter` into `prepare_water.py` with backward-compatible
    aliases in `generate_game.py`, reducing `generate_game.py` from 965 to 797
    lines.
  - Configured Google Cloud Batch compilation via
    `backend/scripts/batch_prepare_water.json` and
    `backend/scripts/submit_water_batch_job.sh`, reusing the
    `prepare-roads:latest` container on `batch-cos` with Spot VM preemption
    retries and multi-stage GCS checkpointing (`world_osm_water.gpkg`,
    `cache/land-polygons-split-4326.zip`, and `cache/filtered_water.osm.pbf`).
  - Integrated localized bounding-box spatial queries in
    `backend/scripts/reroll_dashpoint.py` and updated
    `backend/services/RerollService.php` to leverage `world_osm_water.gpkg` with
    automatic fallback to legacy shapefiles.
- **On-Demand R-Tree Spatial Filtering & Memory Optimization
  (`GpkgSpatialFilter`)**:
  - Implemented streaming on-demand spatial filtering for
    `data/world_osm_water.gpkg` via `GpkgSpatialFilter` in
    `backend/scripts/road_proximity.py` and wired into `build_spatial_filter` in
    `backend/scripts/prepare_water.py`, reducing peak memory consumption
    from >14.3 GB (OOM exit status 137) to **< 1.55 GB Peak RSS** across all
    dashpoint generation algorithms (`random`, `grid`, `road-proximity`).
  - Employs zero-heap STRtree index caching, streaming R-tree bounding boxes
    directly from SQLite virtual tables (`rtree_land_geom`, `rtree_water_geom`)
    in chunks of 100,000 envelopes without loading multi-gigabyte WKB geometry
    blobs into memory.
  - Implemented iterative witness-point subtraction for grid cell dry-land
    classification (`_box_has_dry_land`), querying covering water envelopes
    point-by-point via `representative_point()` rather than performing global
    multi-polygon unions. This accelerated 60.05 km production grid
    classification (141,447 cells) to 10.82 seconds with a 57% LRU cache hit
    rate.
  - Point validation uses local WKB envelope clipping with polar-scaled latitude
    and longitude bounding boxes before projecting to EPSG:6933, guaranteeing
    zero loss of resolution or accuracy for the 100-meter dry-land
    classification.
  - Complete mathematical proofs, memory telemetry, and diagnostic procedures
    are documented in
    [spatial_filtering_analysis.md](./spatial_filtering_analysis.md).
- **Cloud Batch Container Build Provenance Suppression**:
  - Suppressed default Docker BuildKit provenance attestation manifests by
    adding `--provenance=false` to `docker build` in
    `backend/scripts/submit_roads_batch_job.sh` and
    `backend/scripts/submit_water_batch_job.sh`.
  - Ensures pushed images produce a single Docker/OCI image manifest carrying
    the `latest` tag directly, preventing the generation of redundant
    attestation manifests and wrapper OCI Image Indexes in Artifact Registry.
  - Simplifies repository lifecycle management so obsolete untagged images can
    be deleted cleanly by the repository cleanup policy without OCI parent-child
    manifest dependencies.
- **Artifact Registry Automated TTL Cleanup**:
  - Configured 14-day TTL lifecycle cleanup (`delete-older-than-14d`,
    `1209600s`) for all images (`tag_state = "ANY"`) on the `batch` Artifact
    Registry repository in `terraform/main.tf`.
  - Removed the unconditional `keep-tagged-versions` policy so tagged batch
    images age out automatically after 14 days, well beyond the 12-hour max run
    duration and Spot VM preemption retry window.
  - Maintained `delete-untagged` (`older_than = "0s"`) for immediate removal of
    obsolete images whenever a newer build is pushed.
- **Default Game Generation Algorithm Transition (`grid`)**:
  - Transitioned the default dashpoint distribution algorithm from `'random'` to
    `'grid'` (staggered spherical trapezoid grid with 60.05 km cells and 12 km
    minimum separation) across CLI execution
    (`backend/scripts/generate_game.py`) and automated monthly rollover preview
    generation (`backend/scripts/game_utils.py`).
  - Omitting `--algorithm` in `generate_game.py` now routes to
    `generate_grid_dashpoints` with `DEFAULT_GRID_SIZE_KM = 60.05`, generating
    ~35,000 evenly distributed dashpoints worldwide while preserving opt-in
    selection of the legacy `random` algorithm via `--algorithm random`.
  - Updated automated monthly turnover in `game_utils.py`
    (`generate_next_preview_game`) to seed upcoming preview games using the
    `grid` algorithm while streamlining its signature to 4 parameters and
    maintaining full Pylint design compliance.

### 93. Pre-Commit and Pre-Push Hook Stage Split

- Restructured [.pre-commit-config.yaml](../.pre-commit-config.yaml) to decouple
  fast formatters and syntax linters from long-running static analyzers and unit
  test suites, mirroring the configuration established in `lucienve/pikescan`
  (commit `f5340ab`):
  - **Pre-Commit Stage (`stages: [pre-commit]`)**:
    - Assigned lightweight, near-instant format and syntax linters to the
      `pre-commit` stage: `yapf` (Python), `eslint` (JS), `prettier` (Markdown &
      JS), `markdownlint` (Markdown), and `phpcs` (PHP).
    - Guarantees local `git commit` operations complete in ~1–2 seconds,
      eliminating developer friction and encouraging frequent, atomic commits.
  - **Pre-Push Stage (`stages: [pre-push]`)**:
    - Deferred comprehensive static analyzers and test runners to the `pre-push`
      stage: `pylint` (Python AST linting), `mypy` (Python type checking),
      `pyright` (Python type checking), `pytest` (Python backend test suite),
      and `phpunit` (PHP unit test suite).
    - Ensures that deep code health, type safety, and test assertions are
      enforced before code is pushed to remote branches via
      `uv run pre-commit install --hook-type pre-commit --hook-type pre-push`.
  - **Unified CI Pipeline Alignment
    ([.github/workflows/ci-verification.yml](../.github/workflows/ci-verification.yml))**:
    - Split the unified verification runner into two distinct sequential steps:
      `Run Pre-Commit Checks`
      (`uv run pre-commit run --all-files --hook-stage pre-commit`) and
      `Run Pre-Push Checks`
      (`uv run pre-commit run --all-files --hook-stage pre-push`).
    - Surfaces clear visual failure diagnostics in GitHub Actions and ensures
      fast fail-fast behavior when formatting or syntax issues occur before
      spending compute on deep analyzers.
  - **Verification**: Executed both `pre-commit` and `pre-push` hook stages
    across all files, as well as `pytest` and `phpunit` test suites, confirming
    clean exit codes of 0 across all tools.

### 94. Feature Summary Email Workspace Skill & `.agents` Tracking

- Defined a dedicated workspace skill in
  `../.agents/skills/feature-summary-email/SKILL.md` to persist the monthly
  player-facing development summary email workflow for Antigravity.
- Codified the end-to-end runbook:
  - Finding the latest `email-summary/YYYY-MM-DD` Git tag and reviewing commits
    introduced since that release via `git log <latest-email-tag>..HEAD`.
  - Filtering for player-visible enhancements (gameplay, map navigation, field
    logging, draft auto-save, route export, mailing list settings) while
    omitting internal refactoring, dependencies, and infrastructure.
  - Generating an interactive HTML preview artifact using the `generative_ui`
    pattern with theme-neutral inline HTML copy buttons (`text/html` and
    `text/plain`) to bridge WSL to Windows 11 host clipboard (`CF_HTML`) without
    losing rich formatting in Gmail.
  - Applying an annotated Git tag on HEAD once the email is confirmed sent.
- Removed legacy `.agents` exclusion rules from [../.gitignore](../.gitignore)
  to allow workspace skills and agent configurations to be tracked in version
  control.

### 95. Removal of Natural Earth Fallbacks & GeoPackage Freshness Enforcement

- **Deprecation of `ne_10m_*` Fallbacks**:
  - Removed all fallback code paths targeting legacy Natural Earth shapefiles
    (`ne_10m_land.zip`, `ne_10m_lakes.zip`, and regional lake supplements)
    across Python CLI scripts and PHP backend services.
  - Standardized all spatial landmass and inland water filtering exclusively on
    `data/world_osm_water.gpkg` (containing `land` and `water` layers compiled
    from OpenStreetMap).
  - Cleaned up parameter signatures and CLI options in
    [prepare_water.py](../backend/scripts/prepare_water.py),
    [generate_game.py](../backend/scripts/generate_game.py),
    [game_utils.py](../backend/scripts/game_utils.py),
    [reroll_dashpoint.py](../backend/scripts/reroll_dashpoint.py), and
    [RerollService.php](../backend/services/RerollService.php):
    - Replaced `land_zip_path` and `lakes_zip_path` parameters with
      `water_gpkg_path: str = DEFAULT_WATER_GPKG_PATH`.
    - Removed CLI flags `--land-zip` and `--lakes-zip` from
      `reroll_dashpoint.py`.
    - Maintained `land-polygons-split-4326.zip` in `prepare_water.py` as it is
      the upstream OpenStreetMap coastline compilation input used to compile the
      `land` layer of `world_osm_water.gpkg`, not a legacy Natural Earth
      dependency.
- **6-Month Freshness Gate Enforcement**:
  - Enforced a strict 6-month (180 days) freshness gate on
    `data/world_osm_water.gpkg` across both Python
    ([prepare_water.py](../backend/scripts/prepare_water.py) via
    `resolve_water_gpkg`) and PHP
    ([RerollService.php](../backend/services/RerollService.php) via
    `validateWaterGpkg`), matching the existing rule for
    `world_drivable_roads.gpkg`.
  - Missing or stale datasets now fail fast with actionable error messages
    directing operators to download fresh artifacts from Google Cloud Storage or
    rebuild them via Google Cloud Batch workflows.
  - Added working-directory fallback resilience to
    [prepare_roads.py](../backend/scripts/prepare_roads.py)
    (`resolve_dataset_gpkg`) for parity with `prepare_water.py`.
- **Test Suite Modernization & CI Hermeticity**:
  - Updated all Python spatial unit tests in
    [test_generate_game.py](../backend/tests/test_generate_game.py),
    [test_game_utils.py](../backend/tests/test_game_utils.py), and
    [test_reroll_dashpoint.py](../backend/tests/test_reroll_dashpoint.py) to
    mock `backend.scripts.prepare_water.resolve_water_gpkg` and verify
    `water_gpkg_path` routing and layer filtering (`land` and `water`).
  - Added negative error testing asserting that missing or stale water
    GeoPackages trigger immediate fail-fast exceptions.
  - Updated PHPUnit tests in
    [RerollServiceTest.php](../backend/tests/RerollServiceTest.php) to validate
    freshness checking and CLI command construction.

### 96. Data Directory Cleanup, `.gitignore` Tracking Inversion, and Dataset Documentation

- **Data Directory Sanitization**:
  - Removed obsolete legacy Natural Earth shapefile archives (`ne_10m_land.zip`,
    `ne_10m_lakes.zip`, and regional lake supplements) from `data/`.
  - Removed outdated legacy text-only summary example pairs
    (`example_1_input.txt`, `example_1_output.html`, `example_2_input.txt`, and
    `example_2_output.html`) from `data/summary_examples/`, standardizing
    few-shot summary generation and benchmark evaluations on modern rich-context
    examples (`game_1` through `game_5`).
- **`.gitignore` Tracking Policy Inversion**:
  - Inverted the `.gitignore` policy for `data/` from an allowlist pattern to an
    explicit denylist pattern.
  - All project configuration, metadata, and training assets (`README.md`,
    `game_titles.json`, `summary_system_instructions.txt`, and
    `summary_examples/game_*`) are now tracked in version control by default.
  - Explicitly ignored downloaded third-party datasets (`bad_words.txt`,
    `cities15000.txt`, `admin1CodesASCII.txt`, `countryInfo.txt`), GeoPackages
    (`*.gpkg*`), OSM PBF extracts (`*.osm.pbf`), shapefile archives (`*.zip`),
    and temporary cache directories (`cache/`, `*.tmp`, `*.part*`, `*.aria2`).
- **Evaluation Benchmark Suite Alignment**:
  - Updated benchmark parametrization in
    [test_summary_evaluation.py](../backend/tests/test_summary_evaluation.py)
    from `["example_1", "example_2", "game_1", "game_2"]` to
    `["game_1", "game_2", "game_4", "game_5"]`.
  - Updated mock filenames in
    [test_generate_summary.py](../backend/tests/test_generate_summary.py) to
    reflect modern `game_*` prefixes.
- **Documentation Overhaul**:
  - Rewrote [data/README.md](../data/README.md) to document the explicit
    tracking policy, `world_osm_water.gpkg` and `world_drivable_roads.gpkg`
    specifications and 6-month freshness rules, upstream OSM coastline
    compilation source (`land-polygons-split-4326.zip`), Google Cloud Batch
    workflow triggers, and the purpose of few-shot summary assets.

### 97. Ephemeral GCS Staging for OSM Datasets & Lifecycle Optimization

- **Cloud Storage Bucket Reconfiguration (`geodashing-v2-map-data`)**:
  - Reconfigured `resource "google_storage_bucket" "map_data"` in
    [`terraform/main.tf`](../terraform/main.tf) to operate as a strictly
    ephemeral 7-day staging and checkpoint bucket for semiannual Cloud Batch
    compilation jobs (`submit_roads_batch_job.sh` and
    `submit_water_batch_job.sh`).
  - Disabled Autoclass (`autoclass { enabled = false }`) and object versioning
    (`versioning { enabled = false }`), preventing deleted or overwritten
    datasets from generating noncurrent versions that bill for 180 days.
  - Disabled soft delete
    (`soft_delete_policy { retention_duration_seconds = 0 }`) to eliminate the
    7-day post-deletion retention window on temporary PBF and GeoPackage
    artifacts.
  - Broadened the 7-day `Delete` lifecycle rule across all live bucket objects
    (`age = 7`, `with_state = "LIVE"`) without prefix restrictions, aligning
    bucket expiration directly with `PLANET_PBF_CACHE_MAX_AGE_S` (7 days) in
    [`prepare_roads.py`](../backend/scripts/prepare_roads.py) and zeroing out
    resting storage costs between 6-month compilation cycles.
  - Configured a 1-day noncurrent cleanup rule
    (`days_since_noncurrent_time = 1`, `with_state = "ARCHIVED"`) to rapidly
    purge any residual noncurrent versions.
- **Workflow & Operator Documentation Overhaul**:
  - Updated [`data/README.md`](../data/README.md) and
    [`docs/admin_guide.md`](admin_guide.md) to define the 7-day post-batch
    download window and document dataset distribution: copying
    `world_osm_water.gpkg` to both the development machine and production server
    (leveraging `scp`/`rsync -z` to avoid duplicate GCS egress), while keeping
    `world_drivable_roads.gpkg` strictly on the development machine.

### 98. Scalable Game Switcher Popover & Context Management (Phase 1, #149)

- **Decoupled Brand & Game Navigation**:
  - Extracted game context switching out of the `<h1>` brand link into an
    independent `.nav-brand-group` flex container in
    [`public/index.html`](../public/index.html).
  - Replaced the native `<select id="game-selector">` with an accessible custom
    switcher component: `<button id="game-switcher-btn">` and
    `<div id="game-switcher-popover">` dialog overlay.
- **Responsive Status Indication & Popover Hierarchy**:
  - Implemented dual-label responsive text in
    [`public/css/index.css`](../public/css/index.css): `.switcher-label-full`
    renders descriptive status on desktop (`Game 2 (Nov 2026) [ACTIVE] ▾`),
    while `.switcher-label-compact` activates on mobile viewports
    (`G2 • ACTIVE ▾`) to prevent top navigation overflow.
  - Structured the popover menu into two clear functional sections:
    1. **Current & Upcoming Pinned Section**: Highlights the currently active
       game (`[ACTIVE]`) and immediate upcoming preview games (`[PREVIEW]`) with
       accent color borders, status badges, and relative countdown timing
       (`Ends in Xd Yh` / `Starts in Xd Yh`).
    2. **Archive Section**: Groups completed past games chronologically by year
       into collapsible `<details class="game-archive-year">` accordions.
  - Designed mobile positioning to avoid stacking traps: `.nav-brand-group` and
    `.game-switcher` remain static on mobile while the popover positions
    absolutely below `#top-nav`, stretching across the viewport with margin
    guards.
- **Centralized Game Context Controller**:
  - Introduced `window.setGameContext(gameId, options)` in
    [`public/js/app.js`](../public/js/app.js), managing state updates for
    `is_active`, `is_preview`, `start_time`, `title`, and `monthYear` while
    synchronizing hash routing and map bounds.
  - Decoupled deep-linking in
    [`public/js/controllers.js`](../public/js/controllers.js) from select
    element options, triggering `window.setGameContext` programmatically on
    dashpoint and leaderboard views.
- **Automated Verification**:
  - Updated all affected E2E specifications
    ([`e2e/multi_game.spec.js`](../e2e/multi_game.spec.js),
    [`e2e/preview_game.spec.js`](../e2e/preview_game.spec.js),
    [`e2e/accessibility.spec.js`](../e2e/accessibility.spec.js),
    [`e2e/export.spec.js`](../e2e/export.spec.js), and
    [`e2e/visit_markers.spec.js`](../e2e/visit_markers.spec.js)) to interact
    with the new popover triggers and assert mobile compact layout constraints.

### 99. Player Profile Collapsible Accordion Game Cards (Phase 2, #149)

- **Accessible Collapsible Card Architecture**:
  - Refactored `.profile-game-card` in
    [`public/js/controllers.js`](../public/js/controllers.js) from static block
    containers into accessible collapsible accordions.
  - Replaced the card header with a native interactive trigger:
    `<button type="button" class="profile-game-header profile-game-toggle"`
    `aria-expanded="..." aria-controls="...">`.
  - Added rotating chevron indicator (`.profile-accordion-chevron`) and dynamic
    log counter badges alongside total points.
- **Smart Default Expansion Policy**:
  - Automatically identifies if the player has recorded visits in the active
    game; if so, only the active game card expands by default while older games
    collapse.
  - If the player has no logs in the active game, the most recent game
    (`data.games[0]`) expands by default, preventing unnecessary vertical
    scrolling on long player histories.
- **Responsive Layout & Mobile Guardrails**:
  - Implemented responsive wrapping in
    [`public/css/index.css`](../public/css/index.css): on mobile viewports ($\le
    768\text{px}$), the toggle header flexes into a two-row layout (game
    title/badge above, log count and score below), preventing score badges from
    overflowing the glass panel boundary.
- **Automated Testing**:
  - Added dedicated Playwright E2E coverage in
    [`e2e/multi_game.spec.js`](../e2e/multi_game.spec.js) verifying default
    expansion states, ARIA toggle attribute updates, and collapse/expand DOM
    visibility transitions on click.

### 100. Non-Active Game Banner, Back-Nav, & Radar Guard (Phase 3, #149)

- **Floating Game Context Banner**:
  - Implemented `#game-context-banner` in
    [`public/index.html`](../public/index.html) and
    [`public/css/index.css`](../public/css/index.css), floating below `#top-nav`
    with `pointer-events: auto` and `z-index: 450`.
  - Automatically displays on `#home` whenever the user views a non-active past
    game or preview game, providing clear context and a 1-tap
    `Switch to Active Game` button that restores the active game context.
- **Profile Back-Navigation Link**:
  - Added `#dp-back-profile-btn` in
    [`public/templates/dashpoint.html`](../public/templates/dashpoint.html).
  - When navigating to a dashpoint from a player profile log link, tracks
    referrer profile username and game context in
    [`public/js/controllers.js`](../public/js/controllers.js).
  - Displays `← Back to {username}'s Profile` on the dashpoint sheet, restoring
    previous game context and returning to the profile upon click.
- **Radar HUD Suppression for Inactive Games**:
  - Guarded `processProximityRadar()` in
    [`public/js/map.js`](../public/js/map.js) to suppress `#radar-hud` and clear
    active polyline lines whenever `window.currentGameContext.is_active` is
    false.
  - Exposed `window.hideRadarHUD` globally to immediately dismiss the HUD when
    switching game context from the top switcher.
- **Automated Verification**:
  - Added E2E tests in [`e2e/multi_game.spec.js`](../e2e/multi_game.spec.js) and
    [`e2e/radar.spec.js`](../e2e/radar.spec.js) verifying floating banner
    appearance, 1-tap active switch, profile back-navigation, and radar
    suppression during inactive game exploration.

### 101. Leaderboard Stepper, Active Shortcut, & Preview Notice (Phase 4, #149)

- **In-View Chronological Game Stepper**:
  - Implemented `.leaderboard-stepper-row` in
    [`public/templates/leaderboard.html`](../public/templates/leaderboard.html)
    featuring `◀` (`#btn-leaderboard-prev`) and `▶` (`#btn-leaderboard-next`)
    navigation buttons flanking `#leaderboard-cycle-title`.
  - Chronologically sorts games ascending by start time in
    [`public/js/controllers.js`](../public/js/controllers.js) so `◀` steps to
    the immediately older game and `▶` steps to the immediately newer game.
  - Automatically disables stepper buttons at chronological boundaries (e.g.,
    `◀` is disabled on the oldest game; `▶` is disabled on the newest game).
- **One-Tap Active Game Shortcut**:
  - Added `#leaderboard-active-shortcut` with `#btn-leaderboard-active`
    (`↩ Return to Active Game`) below `.dash-hero`.
  - Reveals whenever viewing a historical completed game or upcoming preview
    game, allowing players to instantly return to the active cycle leaderboard
    with a single tap.
- **Dedicated Preview Mode Notice**:
  - Implemented `#leaderboard-preview-notice` with glassmorphic styling and cyan
    accenting in [`public/css/index.css`](../public/css/index.css).
  - Displays scheduled start date and explains that rankings and logs will be
    tracked once the game begins.
  - Renders a dedicated `[ GAME IN PREVIEW MODE • STARTS ... ]` notice in the
    table body when no logs exist for upcoming preview games.
- **Automated Verification**:
  - Added Playwright E2E tests in
    [`e2e/multi_game.spec.js`](../e2e/multi_game.spec.js) and
    [`e2e/preview_game.spec.js`](../e2e/preview_game.spec.js) verifying stepper
    boundary disable states, shortcut navigation, and preview notice display
    across desktop and mobile devices.

### 102. Python 3.15 Runtime, Tooling & Container Migration

- Upgraded the project Python runtime from `3.14` to `3.15` across all
  development, CI, Cloud Batch container, and production environments:
  - Updated [`.python-version`](../.python-version) from `3.14` to `3.15` and
    [`pyproject.toml`](../pyproject.toml) to `requires-python = ">=3.15"`.
  - Regenerated [`uv.lock`](../uv.lock) for Python 3.15 via `uv lock --upgrade`,
    incorporating native Python 3.15 wheels for `pandas` (`3.1.0`), `pyproj`
    (`3.8.0`), `shapely` (`2.2.0`), `numpy` (`2.5.4`), `pydantic-core`
    (`2.50.2`), and `mypy` (`2.4.1`).
  - Aligned static type checker configurations in [`mypy.ini`](../mypy.ini)
    (`python_version = 3.15`) and [`pyrightconfig.json`](../pyrightconfig.json)
    (`"pythonVersion": "3.15"`).
  - Upgraded the Cloud Batch container base image in
    [`backend/scripts/Dockerfile.prepare_roads`](../backend/scripts/Dockerfile.prepare_roads)
    from `ghcr.io/astral-sh/uv:python3.14-bookworm-slim` to
    `ghcr.io/astral-sh/uv:python3.15-trixie-slim`, and updated container
    assertions in
    [`backend/tests/test_prepare_roads.py`](../backend/tests/test_prepare_roads.py).
  - Updated documentation in
    [`.agents/rules/geodashing_rules.md`](../.agents/rules/geodashing_rules.md)
    and [`docs/admin_guide.md`](admin_guide.md).

### 103. Google GenAI 3.1.0 SDK Upgrade (httpx2 Transport & v1 Routing)

- Upgraded `google-genai` from `>=2.19.0` to `>=3.1.0` in
  [`pyproject.toml`](../pyproject.toml) and refreshed [`uv.lock`](../uv.lock):
  - Updated dev dependency `pydantic` constraint from `>=2.11.0` to `>=2.12.5`
    to match the new minimum floor requirement of `google-genai` 3.1.0.
  - Transitioned the internal HTTP transport from legacy `httpx` (`0.28.1`) and
    `httpcore` (`1.0.9`) to `httpx2` (`2.16.0`), `httpcore2` (`2.16.0`), and
    `truststore` (`0.10.5`), removing all transitive dependencies on `httpx`.
  - Removed legacy `vertexai=False` initialization arguments in
    [`get_gemini_client`](../backend/scripts/generate_summary.py), defaulting
    cleanly to the Gemini Developer API endpoint, and updated mock constructor
    assertions in
    [`backend/tests/test_generate_summary.py`](../backend/tests/test_generate_summary.py).
  - Executed precursor live verification confirming `v1` File API upload,
    multimodal image URI interactions, and remote file deletion.
  - Validated qualitative summary generation through the 4-game live benchmark
    evaluation suite in
    [`backend/tests/test_summary_evaluation.py`](../backend/tests/test_summary_evaluation.py).

### 104. Config-Driven Gemini 4 Carbon Evaluation Judge

- Removed hardcoded `"gemini-4-argon"` judge fallbacks from
  [`configure_environment()`](../backend/scripts/generate_summary.py) and
  [`test_evaluate_benchmark_summary()`](../backend/tests/test_summary_evaluation.py)
  so the LLM-as-a-Judge model is strictly controlled via `GEMINI_EVAL_MODEL` in
  `backend/config.ini`.
- Preserved production compatibility by returning `eval_model = None` when
  `GEMINI_EVAL_MODEL` is omitted or whitespace-only in
  [`configure_environment()`](../backend/scripts/generate_summary.py), while
  failing fast in
  [`test_summary_evaluation.py`](../backend/tests/test_summary_evaluation.py)
  before GenAI client initialization if `GEMINI_EVAL_MODEL` is missing.
- Decoupled the judge's `thinking_level` (`"medium"`) from candidate
  `GEMINI_THINKING_LEVEL` in
  [`test_summary_evaluation.py`](../backend/tests/test_summary_evaluation.py)
  and logged the candidate's configured `thinking_level` in evaluation reports.
- Configured `GEMINI_EVAL_MODEL = "gemini-4-carbon"` in
  [`backend/config.ini.example`](../backend/config.ini.example), updated unit
  tests in
  [`backend/tests/test_generate_summary.py`](../backend/tests/test_generate_summary.py)
  for full, omitted, and blank `GEMINI_EVAL_MODEL` cases, and documented the
  requirements in
  [`docs/gemini_model_evaluation.md`](gemini_model_evaluation.md).

### 105. Gemini 4 Hydrogen (High Thinking) Evaluation and Default Adoption

- Evaluated Google GenAI's `gemini-4-hydrogen` model at `thinking_level="high"`
  on the end-to-end benchmark evaluation suite
  ([`backend/tests/test_summary_evaluation.py`](../backend/tests/test_summary_evaluation.py))
  across 4 historical game datasets
  ([summary_examples](../data/summary_examples/)), judged by `gemini-4-carbon`
  (`thinking_level="medium"`).
- Confirmed 100% test pass rate (4 passed in 450.99s) with zero Tier 1
  deterministic HTML violations and strong Tier 2 rubric scores: `5/5` across
  Tone, Accuracy, and Narrative Quality on `game_1`, `game_4`, and `game_5`, and
  `5/5` Tone, `4/5` Accuracy, and `4/5` Narrative Quality on `game_2`.
- Updated default model and thinking level configuration to `gemini-4-hydrogen`
  and `"high"` across
  [`backend/config.ini.example`](../backend/config.ini.example),
  [`backend/scripts/generate_summary.py`](../backend/scripts/generate_summary.py),
  [`backend/tests/test_generate_summary.py`](../backend/tests/test_generate_summary.py),
  [`docs/admin_guide.md`](admin_guide.md), and
  [`docs/gemini_model_evaluation.md`](gemini_model_evaluation.md).

### 106. Private Dashpoint Tags in GPX and KML Exports (#155)

- **Canonical Preset Labels (`TagService`)**:
  - Extended `TagService::ALLOWED_TAGS` in
    [`backend/services/TagService.php`](../backend/services/TagService.php) with
    canonical Title Case labels (`Blue Star`, `Purple Diamond`,
    `Orange Triangle`, `Magenta Square`) and added `TagService::getTagLabel()`
    while preserving the return schema of `getTagsForUserAndGame()` for HTTP
    ETag stability.
- **GPX 1.1 & KML 2.2 Tag Embedding (`ExportService`)**:
  - Updated `ExportService::generateXml()` in
    [`backend/services/ExportService.php`](../backend/services/ExportService.php)
    to accept per-user tag maps and embed private tags in `.gpx` and `.kml`
    exports while leaving `.loc` unchanged.
  - **GPX 1.1**: Replaces `<sym>Waypoint</sym>` with the canonical tag label and
    appends
    `<extensions><gd:tag color="..." shape="...">...</gd:tag></extensions>`
    bound to `xmlns:gd="https://www.geodashing.org/gpx/1"` once on `<gpx>` when
    at least one exported waypoint is tagged.
  - **KML 2.2**: Emits deduplicated `<Style id="tag-{shape}">` blocks using
    Google's white teardrop icon
    (`https://maps.google.com/mapfiles/kml/paddle/wht-blank.png`) tinted via
    ABGR `<IconStyle><color>` (`ffBBGGRR`), references them via `<styleUrl>`,
    adds `<ExtendedData>` (`tag`, `tag_color`, `tag_shape`), and appends
    `Tag: ...` to `<description>` CDATA in strict `ogckml22.xsd` order.
- **Endpoint Isolation, Caching & Disclaimer**:
  - Updated [`public/api/export.php`](../public/api/export.php) to emit
    `Cache-Control: private, no-store` and `Vary: Cookie`, release the session
    lock early via `session_write_close()`, guard non-string `format` inputs,
    and fetch user tags via `TagService` only for non-empty GPX/KML exports.
  - Updated `.export-disclaimer` in
    [`public/templates/search.html`](../public/templates/search.html) to inform
    players that GPX and KML downloads include private tags.
- **Verification**:
  - Expanded unit, GPX 1.1 XSD, and Playwright E2E coverage in
    [`backend/tests/TagServiceTest.php`](../backend/tests/TagServiceTest.php),
    [`backend/tests/ExportServiceTest.php`](../backend/tests/ExportServiceTest.php),
    [`backend/tests/GpxSchemaTest.php`](../backend/tests/GpxSchemaTest.php), and
    [`e2e/export.spec.js`](../e2e/export.spec.js).

### 107. Positive Log Reactions (v1) & Post-Login Redirect (#69)

- **Database Schema & E2E Parity**:
  - Extended [`schema.sql`](../schema.sql) with
    `users.allow_reactions BOOLEAN NOT NULL DEFAULT TRUE` and
    `visit_reactions (visit_id, user_id, reaction_type, created_at)` using
    composite primary key `(visit_id, user_id, reaction_type)` and cascading
    foreign keys.
  - Synchronized [`e2e/setup-test-db.sh`](../e2e/setup-test-db.sh) with
    `allow_reactions` and a baseline peer reaction (`NewUser` reacting `trek` on
    `TestUser`'s visit `id=1` on `GD000-AAAA`).
- **Backend Services, Endpoints & Visit Emails**:
  - Implemented [`ReactionService.php`](../backend/services/ReactionService.php)
    supporting 5 positive reaction types (`like`, `photo`, `story`, `trek`,
    `funny`), batch hydration (`getReactionsForVisits`), peer-only enforcement,
    opt-out enforcement (`403` when author disabled reactions), and idempotent
    add/remove/preference updates (preserving hidden reaction rows on opt-out).
  - Created CSRF- and verified-session-protected REST endpoints
    [`public/api/reactions.php`](../public/api/reactions.php) (`POST`/`DELETE`)
    and
    [`public/api/reaction_preference.php`](../public/api/reaction_preference.php)
    (`POST`).
  - Integrated batch reaction hydration into
    [`DashpointService.php`](../backend/services/DashpointService.php),
    owner-only `allow_reactions` exposure into
    [`ProfileService.php`](../backend/services/ProfileService.php), and a
    conditional `React to this log on Geodashing.org →` footer link into
    [`MailerTrait.php`](../backend/services/MailerTrait.php),
    [`ReportService.php`](../backend/services/ReportService.php), and
    [`EditService.php`](../backend/services/EditService.php) (omitted when the
    author opted out).
  - Added [`ReactionServiceTest.php`](../backend/tests/ReactionServiceTest.php)
    and updated
    [`DashpointServiceTest.php`](../backend/tests/DashpointServiceTest.php),
    [`ProfileServiceTest.php`](../backend/tests/ProfileServiceTest.php),
    [`MailerTraitTest.php`](../backend/tests/MailerTraitTest.php), and
    [`ReportServiceTest.php`](../backend/tests/ReportServiceTest.php).
- **Frontend UI, Post-Login Redirect & E2E Coverage**:
  - Added `addReaction`, `removeReaction`, and `setReactionPreference` in
    [`public/js/api.js`](../public/js/api.js) and `window.authReadyPromise` boot
    synchronization in [`public/js/app.js`](../public/js/app.js).
  - Consolidated `#dashpoint` session polling into one
    `API.checkSession(dp.game_id)` call and built the `.visit-reactions-bar` in
    [`public/js/controllers.js`](../public/js/controllers.js) with race-safe
    optimistic updates, native `popover="auto"` `+` picker and "Who reacted"
    panels, `@media (hover: hover) and (pointer: fine)` CSS tooltips, and
    `@supports (position-area: block-end)` progressive enhancement in
    [`public/css/index.css`](../public/css/index.css).
  - Implemented strict allowlist-validated `#login?redirect=...` return routing
    for `Log in to react` and `LOGIN TO LOG VISIT`, plus the `Log Reactions`
    toggle card on `#profile`.
  - Added Playwright E2E coverage in
    [`e2e/reactions.spec.js`](../e2e/reactions.spec.js) verifying logged-out
    redirect round-trips, self-reaction prohibition, multi-reaction persistence,
    mobile popover layout without horizontal overflow, and `#profile` opt-out
    hiding/preservation.

### 108. Optional `generate_game.py` Title Resolution via `game_titles.json`

- **Shared Title Lookup & Fail-Fast CLI Validation**:
  - Added `lookup_game_title()`, `_resolve_target_month()`, and
    `resolve_game_title()` in
    [`backend/scripts/generate_game.py`](../backend/scripts/generate_game.py)
    and made `-t` / `--title` optional (`default=None`).
  - When `--title` is omitted, `generate_game.py` resolves the target
    `(year, month)` and looks up the `YYYY-MM` entry in
    [`data/game_titles.json`](../data/game_titles.json) before water dataset
    loading or dashpoint generation, exiting with code `1` if no entry exists or
    if the file is missing/invalid.
  - Updated `get_game_title()` in
    [`backend/scripts/game_utils.py`](../backend/scripts/game_utils.py) to
    delegate JSON lookup to `lookup_game_title()` while preserving `--rollover`
    fallback title behavior.
- **Tests & Documentation**:
  - Added unit and CLI tests in
    [`backend/tests/test_generate_game.py`](../backend/tests/test_generate_game.py)
    for JSON lookup, explicit `--title` overrides, missing-title fail-fast
    exits, and date range validation.
  - Updated [`docs/admin_guide.md`](admin_guide.md) and
    [`docs/game_rollover.md`](game_rollover.md) to reflect optional `--title`
    lookup and remove the outdated 40-character limit note.

### 109. Documentation & Code Comment Audit (Phase 1: Markdown Docs & Rules)

- **Repository & Dataset Documentation**:
  - Added `Documentation` and `Development & Verification` sections with
    relative links in [`README.md`](../README.md).
  - Updated [`data/README.md`](../data/README.md) to fix the `prepare_water.py`
    `--input` flag, scope GeoNames downloads to `data/`, clarify
    `game_titles.json` and `game_{id}_input.txt` formats, and list `*.gstmp`.
- **Operations & Evaluation Guides**:
  - Updated [`docs/admin_guide.md`](admin_guide.md) to sync the
    `backend/config.ini` snippet with
    [`config.ini.example`](../backend/config.ini.example), document
    `GpkgSpatialFilter` on-demand R-tree filtering, add `--output-file` for
    `reroll_dashpoint.py`, fix `catchup_emails.php` line references, and add
    sections for `sync_mailing_list.php`, `recreate_thumbnails.php`, and spatial
    dataset preparation.
  - Updated [`docs/game_rollover.md`](game_rollover.md)
    (`uv sync --frozen --no-dev` and Step 4 UI verification for the Game
    Switcher popover, context banner, and leaderboard stepper/preview notice)
    and [`docs/gemini_model_evaluation.md`](gemini_model_evaluation.md)
    (`uv run pytest`, 2 sequential tiers, 4 benchmark datasets).
- **Project Context & Workspace Rules**:
  - Updated Architectural Decisions in
    [`docs/project_context.md`](project_context.md) for all 7 frontend JS
    modules, Node.js `24.18.0`, AI summaries, OSM GeoPackages, and Terraform;
    converted 8 broken relative links to retired/moved files into inline paths;
    and renumbered duplicate milestones sequentially (`87`–`109`).
  - Fixed a typo in
    [`.agents/rules/geodashing_rules.md`](../.agents/rules/geodashing_rules.md).

### 110. Documentation & Comment Audit (Phases 2–4) & Non-Doc Bug Fixes (Phase 5)

- **Code Comment & Docstring Audits (Phases 2–4)**:
  - Audited and updated SQL/Apache/PHP PHPDoc comments (`schema.sql`,
    `public/.htaccess`, `backend/session.php`, `backend/scripts/`,
    `backend/services/`, `public/api/`, `backend/tests/`, `e2e/router.php`),
    Python docstrings/CLI help and batch runner scripts (`backend/scripts/*.py`,
    `Dockerfile.prepare_roads`, `submit_{roads,water}_batch_job.sh`,
    `backend/tests/test_*.py`), and frontend/E2E/Terraform documentation
    (`public/templates/`, `public/js/`, `public/css/`, `e2e/`,
    `terraform/main.tf`).
- **Pipeline, Rollover, Auth, UI & Tooling Fixes (Phase 5)**:
  - [`backend/scripts/prepare_roads.py`](../backend/scripts/prepare_roads.py):
    Stripped surrounding quotes from `GCS_MAP_DATA_BUCKET_NAME` with fallback to
    `DEFAULT_MAP_BUCKET_NAME`, covered by
    [`backend/tests/test_prepare_roads.py`](../backend/tests/test_prepare_roads.py).
  - [`backend/scripts/prepare_water.py`](../backend/scripts/prepare_water.py):
    Wired `--force` / `force=True` through all 4 local and GCS cache/freshness
    guards (`fetch_or_cache_land_polygons_zip`, `_resolve_water_source_pbf`, and
    `fetch_or_cache_planet_pbf`), covered by
    [`backend/tests/test_prepare_water.py`](../backend/tests/test_prepare_water.py).
  - [`backend/scripts/game_utils.py`](../backend/scripts/game_utils.py): Removed
    dead `DEFAULT_DASHPOINT_COUNT` / `--count` rollover options (while keeping
    `generate_game.py --count` intact) and synced
    [`backend/config.ini.example`](../backend/config.ini.example),
    [`docs/admin_guide.md`](admin_guide.md),
    [`docs/game_rollover.md`](game_rollover.md), and
    [`backend/tests/test_game_utils.py`](../backend/tests/test_game_utils.py).
  - [`backend/services/AuthService.php`](../backend/services/AuthService.php):
    Fixed `resetPassword()` error message to
    `"Password must be at least 6 characters."`, with boundary tests added in
    [`backend/tests/AuthServiceTest.php`](../backend/tests/AuthServiceTest.php).
  - [`public/js/controllers.js`](../public/js/controllers.js) &
    [`public/templates/edit.html`](../public/templates/edit.html): Aligned the
    `#edit` catch-block button reset label to `'SAVE EDITS'` and added
    `maxlength="10000"` to `#edit-notes`.
  - [`e2e/lighthouse.spec.js`](../e2e/lighthouse.spec.js),
    [`package.json`](../package.json), & [`pyproject.toml`](../pyproject.toml):
    Updated the Lighthouse dashpoint URL to seeded `GD001-AAAA`, cleaned unused
    `package.json` `main`/`directories.test` fields, included
    [`playwright.config.js`](../playwright.config.js) in ESLint/Prettier
    scripts, and moved `pytest-xdist` into `[dependency-groups].dev` with
    refreshed `uv.lock`.

### 111. Centralized Cloud Logging & Structured Python Script Logging

- **Dedicated 90-Day Log Bucket & Cross-Project Routing**:
  - Added `google_logging_project_bucket_config.geodashing`
    (`retention_days = 90`, `prevent_destroy = true`),
    `google_logging_project_sink.geodashing_bucket`, and
    `google_logging_project_exclusion.geodashing_default` in
    [`terraform/main.tf`](../terraform/main.tf) with bucket outputs in
    [`terraform/outputs.tf`](../terraform/outputs.tf).
  - Paired with a cross-project Log Router-to-Router sink in `lucien-vm-1`
    forwarding `vm2019-vpc` `geodashing_access`, `geodashing_error`, and
    `geodashing_turnover` logs into `geodashing-v2`.
- **Structured Python & Cloud Logging Utility**:
  - Added `google-cloud-logging` to [`pyproject.toml`](../pyproject.toml) and
    created
    [`backend/scripts/logging_utils.py`](../backend/scripts/logging_utils.py)
    with ISO-8601 `stderr` formatting, `CloudLoggingHandler`
    (`logName: geodashing-scripts`, `script`, `component`, `host`,
    `environment`, and `batch_job_id` labels), bounded 2.0s exit flush,
    testing-mode guards, and unit tests in
    [`backend/tests/test_logging_utils.py`](../backend/tests/test_logging_utils.py).
  - Migrated all Python backend scripts (`game_utils.py`, `generate_game.py`,
    `generate_summary.py`, `reroll_dashpoint.py`, `seed_major_cities.py`,
    `road_proximity.py`, `prepare_roads.py`, and `prepare_water.py`) while
    preserving `game_utils.py --list` stdout table output and
    `reroll_dashpoint.py` pure JSON output.
  - Updated Cloud Batch packaging
    ([`Dockerfile.prepare_roads`](../backend/scripts/Dockerfile.prepare_roads),
    [`Dockerfile.prepare_roads.dockerignore`](../backend/scripts/Dockerfile.prepare_roads.dockerignore),
    [`submit_roads_batch_job.sh`](../backend/scripts/submit_roads_batch_job.sh),
    [`submit_water_batch_job.sh`](../backend/scripts/submit_water_batch_job.sh)),
    [`backend/config.ini.example`](../backend/config.ini.example),
    [`docs/admin_guide.md`](admin_guide.md), and
    [`docs/game_rollover.md`](game_rollover.md).

### 112. Terraform Cloud Monitoring Alerting & Script Exception Hardening

- **Terraform-Managed Cloud Monitoring Alerting (`geodashing-v2`)**:
  - Added `alert_notification_email` to
    [`terraform/variables.tf`](../terraform/variables.tf) (with sanitized
    placeholder in
    [`terraform/terraform.tfvars.example`](../terraform/terraform.tfvars.example)),
    `google_monitoring_notification_channel.admin_email`, and three log-based
    `google_monitoring_alert_policy` resources (`script_failures`,
    `php_apache_errors`, `http_5xx_responses`) in
    [`terraform/main.tf`](../terraform/main.tf) with corresponding outputs in
    [`terraform/outputs.tf`](../terraform/outputs.tf).
  - Covers backend Python scripts (`geodashing-scripts` `ERROR+` excluding
    `development`), monthly turnover cron logs (`geodashing_turnover` including
    `uv` `error:` startup failures), Cloud Batch (`batch_task_logs` /
    `batch_agent_logs` excluding transient `exit code 50001`), actionable PHP
    and Apache logs (`geodashing_error` `WARNING+`, `mod_php` `NOTICE+`
    including `error_log()`, `PHP Notice`, and `PHP Deprecated`, minus scanner
    and benign `GoogleGroupService` noise), and `geodashing_access` HTTP `5xx`
    responses.
- **Unhandled Python Exception Logging & Docs**:
  - Hardened `script_logging()` in
    [`backend/scripts/logging_utils.py`](../backend/scripts/logging_utils.py) to
    log unhandled `Exception` instances at `ERROR` with traceback before
    re-raising and flushing handlers, with unit tests in
    [`backend/tests/test_logging_utils.py`](../backend/tests/test_logging_utils.py).
  - Updated Step 5 of [`docs/admin_guide.md`](admin_guide.md) with Terraform
    alerting documentation, cross-project overlap guidance for `lucien-vm-1`,
    and operational caveats.

### 113. Search Indexing, Sitemap Modernization, Deep-Link Rendering & GA4 Host Hygiene

- **Crawling & Canonical Host Consolidation**:
  - Updated [`public/robots.txt`](../public/robots.txt) to allow search engine
    renderers to fetch `/templates/`, public read-only `/api/` endpoints, and
    `/api/auth.php`, while keeping write, export, and mock endpoints disallowed.
  - Updated [`public/.htaccess`](../public/.htaccess) with a `301` redirect from
    apex `geodashing.org` to `https://www.geodashing.org` and
    `Header always set X-Robots-Tag "noindex"` scoped via `%{THE_REQUEST}` to
    `/api/*` and `/templates/*` so raw fragments and JSON are never indexed
    directly while `/sitemap.xml` remains indexable.
- **Google-Aligned XML Sitemap**:
  - Updated [`public/api/sitemap.php`](../public/api/sitemap.php) to
    canonicalize production `baseUrl` to `https://www.geodashing.org` while
    preserving dynamic host URLs for local and E2E environments.
  - Updated
    [`backend/services/SitemapService.php`](../backend/services/SitemapService.php)
    to omit ignored `<changefreq>` and `<priority>` tags, emit valid ISO 8601
    UTC `<lastmod>` timestamps (`formatLastMod()`) derived from approved visit
    logs (`getLoggedDashpoints()`) and game end times
    (`getGamesWithSummaries()`), and omit `<lastmod>` for static views and
    empty, invalid, or future timestamps, with updated PHPUnit coverage in
    [`backend/tests/SitemapServiceTest.php`](../backend/tests/SitemapServiceTest.php).
- **SPA Deep-Link Rendering, Dynamic Metadata & GA4 Hygiene**:
  - Updated [`public/js/app.js`](../public/js/app.js),
    [`public/js/controllers.js`](../public/js/controllers.js), and
    [`public/js/map.js`](../public/js/map.js) to track
    `window.currentResolvedRoute` and `window.currentTrackedPath`, fixing the
    stale-route guard that discarded visit-log payloads on `/?dashpoint=...`
    links, adding `/?profile=...` deep-link and canonical support, guarding
    async metadata/modal transitions, replacing blocking `alert()` calls on
    summary load failures with an inline `#summary-error-notice`, and updating
    `document.title` and `<meta name="description">` dynamically per route.
  - Updated [`public/index.html`](../public/index.html) with `<link>` tags for
    the existing PNG favicons, Apple touch icon, and `site.webmanifest`.
  - Updated [`public/js/analytics.js`](../public/js/analytics.js) to restrict
    `gtag/js` injection to production hostnames (`www.geodashing.org` and
    `geodashing.org`) and record `window.currentTrackedPath` on consent grant.
- **E2E Regression Coverage**:
  - Enabled `AllowOverride All` in [`e2e/Dockerfile`](../e2e/Dockerfile) for
    `.htaccess` parity in the Apache E2E container and added
    [`e2e/seo.spec.js`](../e2e/seo.spec.js) covering `robots.txt`,
    `X-Robots-Tag`, `sitemap.xml`, `/?dashpoint=...`, `/?summary=...`,
    `/?profile=...`, and `localhost` GA4 suppression.

### 114. Gemini 4 Context Caching Opt-Out & Structured Usage Telemetry

- **SDK Upgrade (`google-genai >= 3.9.0`)**:
  - Bumped `google-genai` in [`pyproject.toml`](../pyproject.toml) and
    [`uv.lock`](../uv.lock) to `>=3.9.0` to adopt typed request-level
    `cache_control` support on `client.interactions.create()`.
- **Workload-Specific Gemini 4 Cache-Write Policy**:
  - Updated `generate_summary()` in
    [`backend/scripts/generate_summary.py`](../backend/scripts/generate_summary.py)
    to accept `PromptSources` and `*, enable_cache_writes: bool = False`,
    defaulting single-shot monthly production runs to
    `cache_control={"mode": "off"}` (paying `1.0x` input instead of the January
    12, 2027 `1.25x` cache-write rate for one-off prefixes).
  - Updated
    [`backend/tests/test_summary_evaluation.py`](../backend/tests/test_summary_evaluation.py)
    to pass `enable_cache_writes=True` for candidate generation across the four
    benchmark games while passing `cache_control={"mode": "off"}`
    unconditionally for the LLM-as-a-Judge (`evaluate_summary_quality()`), whose
    short rubric sits below Gemini 4's 4,096-token caching floor.
  - Note that running the live evaluation suite sequentially (`pytest` without
    `-n auto`) is what realizes prefix cache hits across the benchmark games
    within Gemini 4's 5-minute TTL.
- **Structured Cloud Logging Usage Telemetry**:
  - Added `log_usage_metrics()` and `UsageLogContext` in
    [`backend/scripts/generate_summary.py`](../backend/scripts/generate_summary.py)
    to emit `INFO` log entries with `extra={"json_fields": ...}`
    (`jsonPayload.event="gemini_usage"` in `geodashing-scripts`), capturing
    model, `thinking_level`, `cache_writes_enabled`, token counts (input,
    cached, uncached, output, thought), `cache_hit_rate_pct`, and per-modality
    breakdowns.
  - Operational notes: the `geodashing` Cloud Logging bucket defined in
    [`terraform/main.tf`](../terraform/main.tf) retains entries for 90 days, and
    [`backend/scripts/logging_utils.py`](../backend/scripts/logging_utils.py)
    keeps Cloud Logging disabled during `pytest` runs (`PYTEST_CURRENT_TEST`),
    so evaluation telemetry logs locally unless run outside `pytest`.
  - Updated mocked unit tests in
    [`backend/tests/test_generate_summary.py`](../backend/tests/test_generate_summary.py)
    and
    [`backend/tests/test_summary_evaluation.py`](../backend/tests/test_summary_evaluation.py).

### 115. Server-Rendered SEO Metadata, Visible Dashpoint Visits & Crawl Hygiene

- **Server-Side `<head>` Metadata & Canonical Entrypoint**:
  - Renamed `public/index.html` to [`public/index.php`](../public/index.php) and
    added
    [`backend/services/SeoMetaService.php`](../backend/services/SeoMetaService.php)
    to emit route-specific `<title>`, `<meta name="description">`, and
    `<link id="canonical-link" rel="canonical">` in the initial HTML response
    for `?dashpoint=`, `?summary=`, `?game=`, `?profile=`, and `?page=` deep
    links while keeping `/` and `?page=` zero-DB-query and omitting
    `backend/session.php`.
  - Pinned `@googlemaps/markerclusterer` to `2.6.2` in
    [`public/index.php`](../public/index.php) to avoid CDN redirects, added
    `isInitialLoad` metadata preservation in
    [`public/js/app.js`](../public/js/app.js), and added
    `DirectoryIndex index.php` plus a `301` redirect from `/index.html` to `/`
    in [`public/.htaccess`](../public/.htaccess) with matching updates to
    [`public/api/verify.php`](../public/api/verify.php),
    [`e2e/router.php`](../e2e/router.php), [`composer.json`](../composer.json),
    and [`.github/workflows/ci-e2e.yml`](../.github/workflows/ci-e2e.yml).
- **Visible Dashpoint Visits & Crawl/UX Hygiene**:
  - Decoupled public visit rendering from `sessionPromise` in
    [`public/js/controllers.js`](../public/js/controllers.js), replaced the
    hidden `display: none` details toggle with an open-by-default native
    `<details class="visit-details-disclosure" open>` disclosure, and added
    descriptive `alt` attributes on visit photos.
  - Updated [`public/api/auth.php`](../public/api/auth.php) (`action=session`)
    to return HTTP `200` (`status: "unauthenticated"`) for anonymous session
    checks instead of HTTP `401`, and styled `.visit-details-disclosure` and a
    compact mobile `.cookie-banner` in
    [`public/css/index.css`](../public/css/index.css).
  - Added unit and E2E regression tests in
    [`backend/tests/SeoMetaServiceTest.php`](../backend/tests/SeoMetaServiceTest.php),
    [`e2e/seo.spec.js`](../e2e/seo.spec.js), and
    [`e2e/upload.spec.js`](../e2e/upload.spec.js).

### 116. In-Place Export Game Switching, Async Route/Tag Race Guards & E2E Stabilization

- **In-Place `#search` Game Context Updates & Async Race Guards**:
  - Added `routeLoadSeq` and `routeTransitionTimer` cancellation inside
    `initRouting()` in [`public/js/app.js`](../public/js/app.js) so overlapping
    `window.loadRoute()` transitions discard stale fetches, timers, and error
    renders, and clear `content-fade` on 404 routes.
  - Updated `window.setGameContext()` in
    [`public/js/app.js`](../public/js/app.js) to dispatch `gameContextChanged`
    and skip calling `window.loadRoute()` on `#search` / `#search?...`,
    preventing DOM teardown from overwriting user-entered bounding-box
    coordinates and replaying the mobile sheet animation.
  - Added a `_userTagsGeneration` counter in
    [`public/js/api.js`](../public/js/api.js) (incremented by
    `resetUserTagsCache()`) and promise identity cleanup in `loadUserTags()` to
    discard stale cross-game responses.
  - Updated the `#search` controller in
    [`public/js/controllers.js`](../public/js/controllers.js) with
    `isSearchRouteActive` / `isConnected` guards, `gameContextChanged` handling,
    unified `refreshRoutePlannerForGame()` tag reloading, and `detail.gameId`
    filtering in `onTagsChanged`.
- **Export E2E Stabilization (`e2e/export.spec.js`)**:
  - Removed all `{ force: true }` click workarounds in
    [`e2e/export.spec.js`](../e2e/export.spec.js) so Playwright waits for mobile
    `slideUpBottom` animations and layout shifts to settle, tightened
    `Exporting: Game 1` and coordinate-preservation assertions, isolated the
    `NewUser` test in a sibling `Export Tag Isolation` block using the standard
    `{ page }` fixture, and added regression coverage for in-place coordinate
    preservation and route planner tag refresh on game switches.

### 117. E2E Flake Elimination, Timing Stabilization, & Session/IndexedDB Race Fixes (#175)

- **IndexedDB Commit Durability & Session Concurrency Fixes**:
  - Updated `saveDraft()`, `deleteDraft()`, `clearAllDrafts()`, and
    `pruneExpiredDrafts()` in
    [`public/js/draft-storage.js`](../public/js/draft-storage.js) to settle on
    `transaction.oncomplete`, `transaction.onerror`, and `transaction.onabort`
    instead of `request.onsuccess`, preventing reloads from aborting uncommitted
    writes.
  - Added `AuthService::isUserVerified()` and `AuthService::syncCsrfCookie()` in
    [`backend/services/AuthService.php`](../backend/services/AuthService.php)
    with unit tests in
    [`backend/tests/AuthServiceTest.php`](../backend/tests/AuthServiceTest.php),
    synced `$_SESSION['is_verified']` in
    [`public/api/auth.php`](../public/api/auth.php), and restricted rolling
    session/CSRF cookie issuance in
    [`backend/session.php`](../backend/session.php) to authenticated sessions
    while re-issuing CSRF cookies on session regeneration in
    [`public/api/auth.php`](../public/api/auth.php) and
    [`public/api/verify.php`](../public/api/verify.php).
  - Added `async` to the Google Maps script tag in
    [`public/index.php`](../public/index.php) and triggered
    `window.refreshMapBounds()` in `initGameContext()` inside
    [`public/js/app.js`](../public/js/app.js) to prevent boot-order races.
- **Playwright Configuration & Deterministic E2E Suite Stabilization**:
  - Updated [`playwright.config.js`](../playwright.config.js) to disable local
    retry masking (`retries: process.env.CI ? 2 : 0`), retain traces on local
    failures, and cap local workers based on CPU count.
  - Stabilized [`e2e/report_draft.spec.js`](../e2e/report_draft.spec.js)
    (polling IndexedDB before reload and verifying `draftSaved` flush timing)
    and isolated [`e2e/tagging.spec.js`](../e2e/tagging.spec.js) with per-test
    verified DB users and `domcontentloaded` / tag-promise readiness checks.
  - Eliminated `{ force: true }` clicks, hardcoded `waitForTimeout()` sleeps,
    silent assertion bypasses, and inflated per-suite timeouts across
    [`e2e/reroll.spec.js`](../e2e/reroll.spec.js),
    [`e2e/interaction.spec.js`](../e2e/interaction.spec.js),
    [`e2e/map_navigation.spec.js`](../e2e/map_navigation.spec.js),
    [`e2e/visit_markers.spec.js`](../e2e/visit_markers.spec.js),
    [`e2e/radar.spec.js`](../e2e/radar.spec.js),
    [`e2e/lighthouse.spec.js`](../e2e/lighthouse.spec.js),
    [`e2e/accessibility.spec.js`](../e2e/accessibility.spec.js),
    [`e2e/export.spec.js`](../e2e/export.spec.js),
    [`e2e/reactions.spec.js`](../e2e/reactions.spec.js),
    [`e2e/game_loop.spec.js`](../e2e/game_loop.spec.js), and
    [`e2e/upload.spec.js`](../e2e/upload.spec.js).

### 118. GitHub Dependabot Terraform Ecosystem Support

- Added a `terraform` update block to
  [`.github/dependabot.yml`](../.github/dependabot.yml) targeting `"/terraform"`
  on a `weekly` schedule.
- Grouped `minor` and `patch` Terraform provider and module updates under
  `terraform-dependencies` so major upgrades remain standalone pull requests for
  explicit review, matching the existing `npm`, `composer`, and `github-actions`
  configurations.

### 119. Maps JS API Testing Mock, Lazy Loading, and Spike Alerting (#183)

- **Client-Side Testing Stub & Zero-Cost E2E Runs**:
  - Updated [`public/index.php`](../public/index.php) to remove unconditional
    static `markerclusterer` and `maps.googleapis.com` script tags and emit
    `data-maps-mode`, `data-markerclusterer-src`, and (outside
    `APP_ENV=testing`) `data-maps-src` attributes on `<div id="map">`.
  - Added [`public/js/mock-maps.js`](../public/js/mock-maps.js) and matching
    `.mock-map-*` layout styles in
    [`public/css/index.css`](../public/css/index.css) so local and CI Playwright
    runs make zero live Dynamic Maps API or `unpkg.com` requests.
- **Route-Gated Lazy Loading & Resilience**:
  - Implemented `window.ensureMapLoaded()` and `mapLoadState` guards in
    [`public/js/map.js`](../public/js/map.js) and invoked it from
    [`public/js/app.js`](../public/js/app.js) so Maps JS loads only on `#home`
    and `#dashpoint` and skips live loading for known crawler user agents.
  - Added a direct-marker fallback in `plotVectors()` when `markerClusterer` is
    unavailable and added unavailable-bounds feedback in
    [`public/js/controllers.js`](../public/js/controllers.js) for `#search`.
- **Terraform Hardening, CI Triggers, and Regression Tests**:
  - Removed `*127.0.0.1/*` and `*localhost/*` referrers from
    `google_apikeys_key.ui_api_key` and added the `WARNING`-severity
    `maps_api_usage_spike` alert policy (`> 200` HTTP 200 loads/hour) in
    [`terraform/main.tf`](../terraform/main.tf) with its output in
    [`terraform/outputs.tf`](../terraform/outputs.tf).
  - Added PR `concurrency` cancellation and removed `package.json` from
    `on.push.paths` in
    [`.github/workflows/ci-e2e.yml`](../.github/workflows/ci-e2e.yml) so
    Dependabot `devDependencies` bumps run E2E once per PR.
  - Added E2E regression assertions in [`e2e/seo.spec.js`](../e2e/seo.spec.js)
    and [`e2e/map_navigation.spec.js`](../e2e/map_navigation.spec.js) verifying
    lazy loading and zero external Maps requests.

### 120. Static TypeScript Checking for Google Maps JS API

- Added `typescript` and `@types/google.maps` as `devDependencies` in
  [`package.json`](../package.json) with a `typecheck:maps` script
  (`tsc -p tsconfig.maps.json`).
- Created [`tsconfig.maps.json`](../tsconfig.maps.json) and
  [`types/maps-globals.d.ts`](../types/maps-globals.d.ts) deriving mock contract
  types from `@types/google.maps` and typing app globals used by
  [`public/js/map.js`](../public/js/map.js).
- Annotated [`public/js/mock-maps.js`](../public/js/mock-maps.js) against those
  contracts, removed the invalid `padding` option from `google.maps.MapOptions`
  and `setMap()` call on `AdvancedMarkerElement` visit markers in
  [`public/js/map.js`](../public/js/map.js), and added JSDoc type annotations
  for custom marker and DOM types.
- Wired a `typecheck-maps` `pre-push` hook in
  [`.pre-commit-config.yaml`](../.pre-commit-config.yaml) so CI automatically
  checks Maps API drift via
  [`.github/workflows/ci-verification.yml`](../.github/workflows/ci-verification.yml).

### 121. Node.js 26 Active LTS Migration

- Updated [`.nvmrc`](../.nvmrc) from a fixed patch (`24.18.0`) to the major line
  `26` (Active LTS) and updated `engines.node` in
  [`package.json`](../package.json) and
  [`package-lock.json`](../package-lock.json) to `>=26.0.0`.
- Configured
  [`.github/workflows/ci-verification.yml`](../.github/workflows/ci-verification.yml)
  and [`.github/workflows/ci-e2e.yml`](../.github/workflows/ci-e2e.yml) to
  consume `.nvmrc` via `node-version-file: '.nvmrc'` as a single source of
  truth, and added `.nvmrc` to the PR trigger paths in `ci-e2e.yml`.
- Updated [`README.md`](../README.md) and
  [`.agents/rules/geodashing_rules.md`](../.agents/rules/geodashing_rules.md) to
  document Node.js 26 and remove hardcoded `nvm` patch paths.
