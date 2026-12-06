# Geodashing V2 - Game Administration & Lifecycle Operations Guide

This document provides a comprehensive operational guide for the Geodashing V2
platform game administrator. It details the administrative command-line
utilities, their configuration, internal mechanics, and a step-by-step procedure
for executing monthly game rollovers on the production machine.

---

## 1. System Requirements & Environment Setup

All administrative utilities are located in the `backend/scripts/` directory and
must be executed in an environment matching the core production specifications.

### Technical Target Versions

- **Python**: `3.15` (Pinned via `.python-version`)
- **PHP**: `8.5`
- **MySQL**: `8.4.8`

### Installation & Virtual Environment Setup

`uv` (Astral) is used to manage Python runtimes and isolate dependencies:

```bash
# Install uv (if not already installed)
curl -LsSf https://astral.sh/uv/install.sh | sh

# Navigate to the project root
# (Example working directory: /path/to/geodashing-v2)

# Synchronize all dependencies and create/update the virtual environment
uv sync
```

### Required Configuration (`backend/config.ini`)

All scripts securely connect to the database and external API services using
parameters parsed from `backend/config.ini`. An administrative layout requires
the following sections configured:

```ini
[config]
UV_BIN = "/path/to/.local/bin/uv"

[database]
DB_HOST = "127.0.0.1"
DB_PORT = "3306"
DB_NAME = "geodashing"
DB_USER = "geodashing"
DB_PASS = "secure_password"

[mail]
GOOGLE_APPLICATION_CREDENTIALS = "backend/gcp-credentials.json"
MAILING_LIST_ADDRESS = "tracker@geodashing.org"
GOOGLE_GROUP_ADMIN_USER = "tracker@geodashing.org"
GOOGLE_GROUP_KEY = "dashers@geodashing.org"

[google]
GOOGLE_MAPS_API_KEY = "AIzaSy..."

[gemini]
GEMINI_API_KEY = "AIzaSy..."
GEMINI_MODEL = "gemini-4-hydrogen"
GEMINI_EVAL_MODEL = "gemini-4-carbon"
GEMINI_THINKING_LEVEL = "high"
GEMINI_PROJECT_ID = "your-gcp-project-id"

[reroll]
REROLL_ENABLED = true
REROLL_MAX_RADIUS_KM = 10.0
REROLL_MAX_PER_PLAYER = 3
REROLL_NOTIFICATION_EMAIL = "tracker@geodashing.org"

[game]
TIMEZONE = "America/New_York"
SEND_TURNOVER_ANNOUNCEMENT = true

[gcs]
GCS_MAP_DATA_BUCKET_NAME = "geodashing-v2-map-data"
ROADS_GPKG_PATH = "data/world_drivable_roads.gpkg"
WATER_GPKG_PATH = "data/world_osm_water.gpkg"

[logging]
CLOUD_LOGGING_PROJECT_ID = "geodashing-v2"
LOGGING_ENVIRONMENT = "production"
```

---

## 2. Deep Dive: Administrative Command Line Utilities

The system relies on several backend utilities to manage game lifecycles,
validate generated summaries, prepare spatial datasets, and maintain player
notifications.

### A. `generate_game.py` (Game Generator Engine)

Generates globally distributed, geographically balanced geodashing points
situated on land (or up to 100 meters offshore) and initializes new games in the
database.

- **Location**: `backend/scripts/generate_game.py`
- **Execution Command**:

  ```bash
  uv run python -m backend.scripts.generate_game [options]
  ```

#### Command Line Arguments (`generate_game.py`)

| Flag | Long Form      |  Type   | Description                                                                                                                                 |
| :--- | :------------- | :-----: | :------------------------------------------------------------------------------------------------------------------------------------------ |
| `-t` | `--title`      |  `str`  | Optional game title override. When omitted, looks up `YYYY-MM` in `data/game_titles.json` and exits with an error if no entry exists.       |
| `-c` | `--count`      |  `int`  | Total number of dashpoints to randomly distribute globally under `--algorithm random`. Defaults to `35000`.                                 |
| `-m` | `--month`      |  `int`  | Optional month (1–12) for the game schedule. Defaults to the current month.                                                                 |
| `-y` | `--year`       |  `int`  | Optional year for the game schedule. Defaults to the current year.                                                                          |
|      | `--preview`    | `flag`  | Generates the game in an inactive "preview" state (`is_active = FALSE`) instead of immediately activating it.                               |
|      | `--algorithm`  |  `str`  | Generation strategy: `grid` (default), `random`, or `road-proximity`.                                                                       |
|      | `--grid-size`  | `float` | Grid cell size in km when using `grid` or `road-proximity`. Defaults to `60.05`.                                                            |
|      | `--roads-gpkg` |  `str`  | Optional path to road GeoPackage for `road-proximity` (defaults to config or `data/world_drivable_roads.gpkg`). Must be $\le 6$ months old. |
|      | `--water-gpkg` |  `str`  | Optional path to water GeoPackage for dry-land filtering (defaults to config or `data/world_osm_water.gpkg`). Must be $\le 6$ months old.   |

#### Internal Mechanics

1. **Algorithm Strategies**:
   - **`grid` (Default)**: Tiles the globe from $-90^\circ$ to $+90^\circ$ into
     staggered latitude bands of spherical trapezoids of roughly `--grid-size`
     km with randomized latitude and longitude origin shifts. Executes two
     sampling passes:
     - **Pass 1 (Base Darts)**: Samples 1 random candidate coordinate per cell
       globally and validates dry land.
     - **Pass 2 (Cardinal Water Redistribution)**: For cells whose Pass 1 dart
       hit water, throws 1 additional bonus dart into each of its 4 cardinal
       neighbor cells (North, South, East, West) and keeps those landing on dry
       land (non-cascading).
     - **12 km Minimum Distance Check**: Every dry-land candidate must be at
       least 12 km from all existing dashpoints. If a candidate collides within
       12 km, up to 50 replacement attempts are drawn inside the cell before
       giving up.
   - **`random`**: Generates raw global coordinates utilizing uniform spherical
     distribution (Poisson sampling) until `--count` valid dry-land dashpoints
     are placed.
   - **`road-proximity` (Spherical Grid with Road Proximity)**: Uses the same
     spherical grid decomposition and two-pass water-only cardinal neighbor
     bonus logic as `grid`, but instead of selecting random land points, samples
     candidates strictly within $\le 50\text{ m}$ of a qualifying drivable road
     from OpenStreetMap (`world_drivable_roads.gpkg`).
     - **Road Dataset Freshness Gate**: Enforces that the road GeoPackage
       exists, is non-empty, and has an `mtime` within the last 6 months (180
       days). If missing or older than 6 months, execution terminates with an
       actionable error pointing the administrator to
       [README.md](../data/README.md) to rebuild it via the Cloud Batch pipeline
       (`./backend/scripts/submit_roads_batch_job.sh`) and download the staged
       GeoPackage from `gs://geodashing-v2-map-data` during its 7-day staging
       window.
     - **Pass 1 (Base Road Darts)**: Shuffles all dry land cells and samples 1
       candidate within 50 m of a qualifying road in that cell.
     - **Pass 2 (Water-Only Cardinal Redistribution)**: For water-only cells (0%
       dry land), attempts 1 bonus road dart in each cardinal neighbor cell that
       contains land (non-cascading).
     - **12 km Spacing Enforcement**: Enforces a minimum 12 km spacing between
       all placed points on the unit sphere, retrying up to 50 times per cell.
       Cells without roads or where all candidates collide yield 0 points and do
       not trigger cardinal redistribution.
2. **Landmass Filtering (EPSG:6933)**:
   - Evaluates coordinates against dry land using the high-resolution
     OpenStreetMap dataset (`data/world_osm_water.gpkg`, containing `land` and
     `water` layers). The dataset must be $\le 6$ months old (180 days) or
     execution fails immediately.
   - Uses `GpkgSpatialFilter` to stream SQLite R-tree envelopes
     (`rtree_land_geom`, `rtree_water_geom`) from disk without loading all
     polygons into memory, keeping peak RAM under 1.55 GB (see
     [spatial_filtering_analysis.md](spatial_filtering_analysis.md)).
   - Rejects open-ocean candidates immediately via `land_tree` envelope checks
     without reading SQLite WKB blobs. For remaining candidates, fetches only
     locally intersecting polygons via a 256-entry LRU cache, clips them to the
     search box, projects to Cylindrical Equal-Area (`EPSG:6933`), and checks a
     100m coastal buffer.
   - An in-memory `SpatialFilter` (using `subdivide_geometry` and selective
     polygon preparation) serves as a fallback for bounding-box-clipped queries
     such as `reroll_dashpoint.py`.
3. **Profanity Filtering & ID Generation**:
   - Generates systematic alphanumeric sequence IDs prefixed by the game context
     (e.g., `GD001-ABCD`).
   - Cross-references each sequence against a local 4-letter profanity list
     (`data/bad_words.txt`) and dynamically skips forbidden sequences.
4. **Database Seeding**: Inserts records in structured batches of `5000` using
   WKT syntax `POINT(lat lon)` to guarantee spatial indexing alignment with
   MySQL 8.4.8 SRID 4326.

---

### B. `game_utils.py` (Lifecycle & Summary Validator)

Maintains game activation status and provides strict schema validation for
admin-submitted HTML summaries.

- **Location**: `backend/scripts/game_utils.py`
- **Execution Command**:

  ```bash
  uv run python -m backend.scripts.game_utils [commands]
  ```

#### Command Line Arguments (`game_utils.py`)

| Flag               |  Type  |  Argument   | Description                                                                                                                                 |
| :----------------- | :----: | :---------: | :------------------------------------------------------------------------------------------------------------------------------------------ |
| `--list`           | `flag` |      —      | Lists all database games chronologically, showing ID, active status, start/end times, and titles.                                           |
| `--activate`       | `int`  |  `GAME_ID`  | Deactivates all currently active games and sets the target game's `is_active` to `TRUE`.                                                    |
| `--upload-summary` | `str`  | `FILE_PATH` | Parses, validates, and uploads a local HTML summary file. Requires `--game_id`.                                                             |
| `--email-summary`  | `flag` |      —      | Emails the HTML summary for the specified game_id to the mailing list. Requires `--game_id`.                                                |
| `--game_id`        | `int`  |  `GAME_ID`  | Specifies the target game ID when uploading or emailing an HTML summary.                                                                    |
| `--rollover`       | `flag` |      —      | Executes complete automated end-of-month turnover: promotes preview to active, seeds next preview game, and emails announcement to players. |
| `--dry-run`        | `flag` |      —      | Simulates the turnover execution without making database changes or sending emails.                                                         |
| `--year`           | `int`  |   `YYYY`    | Optional override for the target activation year (used with `--rollover`).                                                                  |
| `--month`          | `int`  |   `1-12`    | Optional override for the target activation month (used with `--rollover`).                                                                 |

#### Automated Monthly Rollover (`--rollover`)

The `--rollover` command automates the end-of-month game transition at
`00:00:00 America/New_York` on the 1st of each month:

1. **Current Month Activation**: Inspects games for the current month. If
   exactly one preview game exists, it promotes it to active
   (`is_active = TRUE`) and deactivates all others. If no preview game exists or
   multiple conflicting games exist, it fails fast with a non-zero exit code to
   alert administrators.
2. **Next Month Preview Generation**: Checks if a preview game exists for the
   upcoming month. If not, it looks up the pre-planned title from
   `data/game_titles.json` (or uses a fallback pattern), generates ~35,000
   dashpoints using the `grid` algorithm (`60.05` km cells), and inserts the new
   preview game (`is_active = FALSE`).
3. **Turnover Announcement Email**: Constructs and dispatches a multipart
   HTML/plain-text announcement email to the player mailing list
   (`MAILING_LIST_ADDRESS`) via the Gmail REST API.

#### HTML Fragment Safety & Validation rules

To prevent cross-site scripting (Stored XSS) and layout breakages in user
browsers and sitemaps, the parser enforces these rules:

- **Whitelist Compliance**: Strictly limits acceptable structural tags to: `h2`,
  `h3`, `h4`, `h5`, `h6`, `p`, `div`, `span`, `br`, `hr`, `strong`, `b`, `em`,
  `i`, `u`, `code`, `pre`, `blockquote`, `ul`, `ol`, `li`, `a`, `img`.
- **Layout & Script Bans**: Rejects all page structural elements (`html`,
  `head`, `body`), styles (`style`), and interactive scripts (`script`,
  `iframe`, `svg`).
- **Tag Balancing**: Employs standard stack tracking via
  `html.parser.HTMLParser` to ensure all elements are properly nested and
  closed.
- **Hyperlink Security**: Mandates that `<a>` tags include `href` attributes
  starting exclusively with `http://`, `https://`, `/`, or `#`.
- **Image Integrity**: Restricts `<img>` tags to possess valid, non-empty `src`
  attributes.

---

### C. `generate_summary.py` (AI Game Summary Generator)

Harnesses the Gemini Developer API via the Google GenAI SDK to synthesize a
structured, HTML-formatted summary of player achievements, outstanding logs, and
game statistics.

- **Location**: `backend/scripts/generate_summary.py`
- **Execution Command**:

  ```bash
  uv run python -m backend.scripts.generate_summary --game_id GAME_ID --output_dir DIR_PATH
  ```

#### Command Line Arguments (`generate_summary.py`)

| Parameter      | Type  | Description                                                                                                             |
| :------------- | :---: | :---------------------------------------------------------------------------------------------------------------------- |
| `--game_id`    | `int` | **Required.** The database ID of the completed game to summarize.                                                       |
| `--output_dir` | `str` | **Required.** The absolute or relative path to a directory where the input dump and synthesized output will be written. |

#### Workflow & AI Integration

1. **Data Extraction**: Queries the database to extract the final game score
   rankings and all approved player logs (`status = 'approved'`) containing
   notes and user-uploaded photos.
2. **Spatial Context Enrichment**: Performs highly efficient
   `ST_Distance_Sphere` lookups against the local `major_cities` spatial table
   to resolve the nearest major city, state, and country for each geodashing
   visit.
3. **Media Processing & AI Uploads**:
   - Identifies user-uploaded photos from log metadata.
   - Downloads full-resolution images into local secure temporary files.
   - Uploads raw bytes to the Google AI Studio remote files API
     (`client.files.upload`) so Gemini can visually evaluate the photographs
     inline.
4. **Prompt Synthesis & Generation**:
   - Loads system-level instructions (`data/summary_system_instructions.txt`)
     detailing the expected HTML output structure (subheadings restricted to
     `<h2>`/`<h3>` for accessibility, absolute hyperlinks, and
     thumbnail-to-image layouts).
   - Injects few-shot historical templates from `data/summary_examples/` as chat
     history.
   - Dispatches the structured dataset and uploaded image components to
     `gemini-4-hydrogen` with configurable thinking level reasoning
     (`GEMINI_THINKING_LEVEL`).
5. **Output Export**: Saves a plain-text prompt dump to `game_<id>_input.txt`
   and the final sanitized HTML fragment to `game_<id>_output.html`.
6. **Hermetic Resource Clean-up**: Automatically purges all local temporary
   downloaded files and issues API requests to permanently delete uploaded files
   from remote Gemini servers before exiting.

---

### D. `seed_major_cities.py` (Spatial Table Populator)

Populates the system's spatial `major_cities` database table to enable
near-instantaneous spatial distance calculations for reporting.

- **Location**: `backend/scripts/seed_major_cities.py`
- **Execution Command**:

  ```bash
  uv run python -m backend.scripts.seed_major_cities
  ```

#### Core Details

- Ingests the GeoNames standard datasets located in the `data/` directory:
  - `cities15000.txt`: Geonames coordinate data for populated places with
    populations exceeding 15,000.
  - `admin1CodesASCII.txt`: Administrative divisions mapping region codes to
    ASCII names.
  - `countryInfo.txt`: Country mapping codes.
- Wipes the existing table using a transactional `TRUNCATE TABLE major_cities`
  command.
- Processes data in batches of `5000` and inserts records with geometries
  aligned to WGS84 coordinates (Latitude, Longitude ordering) for
  high-performance `ST_Distance_Sphere` spatial querying.

---

### E. `reroll_dashpoint.py` (Dashpoint Rerolling Utility)

Relocates a single preview game dashpoint on dry land within a specified maximum
radius.

- **Location**: `backend/scripts/reroll_dashpoint.py`
- **Execution Command**:

  ```bash
  uv run python -m backend.scripts.reroll_dashpoint --lat LAT --lon LON [options]
  ```

#### Command Line Arguments (`reroll_dashpoint.py`)

| Flag | Long Form         |  Type   | Description                                                                                                                 |
| :--- | :---------------- | :-----: | :-------------------------------------------------------------------------------------------------------------------------- |
|      | `--lat`           | `float` | **Required.** The latitude coordinate of the original location.                                                             |
|      | `--lon`           | `float` | **Required.** The longitude coordinate of the original location.                                                            |
|      | `--max-radius-km` | `float` | The maximum distance (in kilometers) to relocate the point. Defaults to `10.0` (minimum relocation distance is 100 meters). |
|      | `--water-gpkg`    |  `str`  | Optional path to the water GeoPackage. Defaults to `data/world_osm_water.gpkg` or `config.ini`. Must be $\le 6$ months old. |
|      | `--output-file`   |  `str`  | Optional file path where the JSON result (`status`, `lat`, `lon`) is also written.                                          |
|      | `--verbose`       | `flag`  | Enables verbose console logs and progress status messages during execution. Defaults to `False` (silent).                   |

Candidates are validated against a bounding-box-clipped `SpatialFilter`
(`EPSG:6933`) with a 100m coastal buffer.

---

### F. `catchup_emails.php` (Manual Email Notification Dispatcher)

A PHP helper tool to manually dispatch structured HTML report emails to the game
mailing list for claims logged before the automated reporting framework was
initialized.

- **Location**: `backend/scripts/catchup_emails.php`
- **Execution Command**:

  ```bash
  php backend/scripts/catchup_emails.php
  ```

#### Usage Details

Before executing the script, manually edit the SQL filter statement (lines
24–30, `WHERE` clause on line 29) inside `backend/scripts/catchup_emails.php` to
isolate the target subset of visits:

```php
// Example: Filter to isolate specific visit IDs logged during migration
$stmt = $db->query("
    SELECT v.*, u.username, d.game_id
    FROM visits v
    JOIN users u ON v.user_id = u.id
    JOIN dashpoints d ON v.dashpoint_id = d.id
    WHERE v.id IN (101, 102, 103)
");
```

---

### G. `sync_mailing_list.php` (Google Group Mailing List Synchronizer)

CLI-only PHP utility that reconciles verified player accounts in MySQL against
the `dashers@geodashing.org` Google Group via `GoogleGroupService`.

- **Location**: `backend/scripts/sync_mailing_list.php`
- **Execution Command**:

  ```bash
  # Preview changes (default mode)
  php backend/scripts/sync_mailing_list.php [--dry-run] [--all-verified]

  # Apply membership and database updates
  php backend/scripts/sync_mailing_list.php --execute [--all-verified]
  ```

- **Flags**:
  - `--dry-run`: Previews discrepancies without modifying Google Groups or MySQL
    (default).
  - `--execute`: Enrolls missing players in the Google Group and updates
    `subscribe_group = 1` in MySQL.
  - `--all-verified`: Targets all verified players (`is_verified = 1`) instead
    of only opted-in users (`subscribe_group = 1`).
  - `-h`, `--help`: Prints usage instructions.

---

### H. `recreate_thumbnails.php` (EXIF Thumbnail Repair Utility)

One-off PHP utility that scans visit photos in MySQL, detects images with EXIF
`Orientation > 1`, regenerates oriented 800px thumbnails via `MediaService`, and
re-uploads the `_thumb` objects to Google Cloud Storage.

- **Location**: `backend/scripts/recreate_thumbnails.php`
- **Execution Command**:

  ```bash
  php backend/scripts/recreate_thumbnails.php
  ```

---

### I. Spatial Dataset Preparation (`prepare_water.py` & `prepare_roads.py`)

Both OpenStreetMap GeoPackage datasets (`data/world_osm_water.gpkg` and
`data/world_drivable_roads.gpkg`) can be built locally or compiled on Google
Cloud Batch Spot VMs via `backend/scripts/submit_water_batch_job.sh` and
`backend/scripts/submit_roads_batch_job.sh`. See
[data/README.md](../data/README.md) for full CLI flags, Cloud Batch commands,
and the 7-day GCS staging workflow.

---

## 3. End-of-Month Game Rollover & Lifecycle Operations

For detailed, step-by-step instructions on executing monthly game rollovers,
generating AI summaries, and shifting active game sequences on the production
server, please refer to the standalone
[Game Rollover & Summary Generation Guide](game_rollover.md).

---

## 4. Production Monitoring & Error Reporting (Google Cloud)

Geodashing V2 centralizes its logs in a dedicated **90-day retention** Cloud
Logging bucket (`geodashing`) inside the `geodashing-v2` GCP project:

- **Apache & Turnover Logs (via Ops Agent + Cross-Project Sink)**: The
  production VM (`vm2019-vpc`) resides in `lucien-vm-1`. The **Google Cloud Ops
  Agent** ships `geodashing_access`, `geodashing_error`, and
  `geodashing_turnover` to `lucien-vm-1`, where the Terraform-managed
  `geodashing-to-geodashing-v2` Log Router sink forwards them to `geodashing-v2`
  into the `geodashing` bucket (while keeping VM logs visible in `lucien-vm-1`).
- **Python Backend Scripts (Direct Cloud Logging)**: All Python scripts under
  `backend/scripts/` use
  [`backend/scripts/logging_utils.py`](../backend/scripts/logging_utils.py) to
  emit ISO-8601 timestamped logs to `stderr` and structured entries directly to
  `geodashing-v2` (`logName: geodashing-scripts`) tagged with `script`,
  `component`, `host`, `environment`, and optional `batch_job_id` labels.
- **Cloud Batch Datasets (`prepare_roads.py` & `prepare_water.py`)**: Cloud
  Batch jobs emit both structured `geodashing-scripts` entries and raw
  container/subprocess output (`batch_task_logs`, capturing `aria2c`, `osmium`,
  and `ogr2ogr` progress). Both streams are routed into the 90-day `geodashing`
  bucket, and `_Default` excludes Geodashing logs in `geodashing-v2` to prevent
  duplicate storage.

### Step 1: Assign IAM Roles to Service Accounts

- **GCE VM Service Account (`lucien-vm-1`)**: `vm2019-vpc` runs under
  `174669942892-compute@developer.gserviceaccount.com`, which requires:
  1. **Logs Writer** (`roles/logging.logWriter`)
  2. **Error Reporting Writer** (`roles/clouderrorreporting.writer`)
  3. **Monitoring Metric Writer** (`roles/monitoring.metricWriter`)
- **Geodashing Uploader Service Account (`geodashing-v2`)**:
  `geodashing-uploader@geodashing-v2.iam.gserviceaccount.com` (referenced by
  `backend/gcp-credentials.json` on `vm2019-vpc` and attached to Cloud Batch
  VMs) has `roles/logging.logWriter` managed in
  [`terraform/main.tf`](../terraform/main.tf).
- **Web Server Read Access for `reroll_dashpoint.py`**: Because Apache/PHP
  (`www-data`) invokes `reroll_dashpoint.py`, ensure `www-data` has read access
  to `backend/gcp-credentials.json`:

  ```bash
  ls -la /home/lucienve/src/geodashing-v2/backend/gcp-credentials.json
  ```

### Step 2: Install the Ops Agent on the VM

Log in to the GCE instance via SSH and run the official GCP installation script
to install the Ops Agent:

```bash
# Download and run the Ops Agent installation script
curl -sSO https://dl.google.com/cloudagents/add-google-cloud-ops-agent-repo.sh
sudo bash add-google-cloud-ops-agent-repo.sh --also-install

# Verify that the service is running
sudo systemctl status google-cloud-ops-agent
```

### Step 3: Configure the Ops Agent Logging Pipeline

The Ops Agent uses dedicated `geodashing_error` and `geodashing_access`
receivers (excluding those paths from the wildcard Apache receivers so logs are
not double-ingested in `lucien-vm-1`) as well as `geodashing_turnover` for
monthly turnover cron logs.

1. Confirm the Geodashing Apache `ErrorLog` and `CustomLog` filenames and open
   `/etc/google-cloud-ops-agent/config.yaml`:

   ```bash
   grep -rnE "(ErrorLog|CustomLog)" /etc/apache2/sites-enabled/geodashing*.conf
   sudo nano /etc/google-cloud-ops-agent/config.yaml
   ```

2. Configure the receivers and pipeline:

   ```yaml
   logging:
     receivers:
       geodashing_error:
         type: apache_error
         include_paths:
           - /var/log/apache2/geodashing_error.log
       geodashing_access:
         type: apache_access
         include_paths:
           - /var/log/apache2/geodashing_access.log
       apache_error:
         type: apache_error
         include_paths:
           - /var/log/apache2/*error.log
           - /var/log/apache2/error.log
         exclude_paths:
           - /var/log/apache2/geodashing_error.log
       apache_access:
         type: apache_access
         include_paths:
           - /var/log/apache2/*access.log
           - /var/log/apache2/access.log
         exclude_paths:
           - /var/log/apache2/geodashing_access.log
       geodashing_turnover:
         type: files
         include_paths:
           - /var/log/geodashing/turnover.log
     service:
       pipelines:
         apache_pipeline:
           receivers:
             - geodashing_error
             - geodashing_access
             - apache_error
             - apache_access
             - geodashing_turnover
   ```

3. Ensure `/var/log/geodashing` exists and is writable by the cron user
   (`lucienve`):

   ```bash
   sudo mkdir -p /var/log/geodashing
   sudo chown -R lucienve:www-data /var/log/geodashing
   sudo chmod 775 /var/log/geodashing
   ```

4. Save the file and restart the agent to apply changes:

   ```bash
   sudo systemctl restart google-cloud-ops-agent
   ```

### Step 4: Setting Up the Monthly Turnover Cron Job

On the production VM (`vm2019-vpc`), the turnover cron job is configured via
`/etc/cron.d/geodashing-turnover` to trigger the automated rollover at `05:00`
`America/New_York` on the 1st of every month using `uv run --no-sync --no-dev`
and write output to `/var/log/geodashing/turnover.log`:

1. Edit or create `/etc/cron.d/geodashing-turnover`:

   ```bash
   sudo nano /etc/cron.d/geodashing-turnover
   ```

2. Add or update the scheduled turnover entry:

   ```cron
   # Geodashing Monthly Turnover: Runs at 05:00 America/New_York on the 1st of every month
   CRON_TZ=America/New_York
   PATH=/home/lucienve/.local/bin:/home/lucienve/.cargo/bin:/usr/local/bin:/usr/bin:/bin
   0 5 1 * * lucienve cd /home/lucienve/src/geodashing-v2 && uv run --no-sync --no-dev python -m backend.scripts.game_utils --rollover >> /var/log/geodashing/turnover.log 2>&1
   ```

3. Ensure the file has standard permissions:

   ```bash
   sudo chmod 644 /etc/cron.d/geodashing-turnover
   ```

### Step 5: Google Cloud Monitoring Alerting (Terraform-Managed)

Cloud Monitoring alerting in `geodashing-v2` is defined as code in
[`terraform/main.tf`](../terraform/main.tf) and routed to the administrator
email configured via `alert_notification_email` in
[`terraform/variables.tf`](../terraform/variables.tf)
(`google_monitoring_notification_channel.admin_email`, defaulting to
`lucienve@gmail.com`).

#### Configured Alert Policies

1. **`Geodashing Script & Turnover Failures`** (`script_failures`, severity
   `ERROR`, 300s rate limit, 6h auto-close):
   - **`geodashing-scripts`**: Matches `severity >= ERROR` (excluding
     `labels.environment="development"`), covering explicit script errors and
     unhandled Python exceptions logged via
     [`backend/scripts/logging_utils.py`](../backend/scripts/logging_utils.py).
   - **`geodashing_turnover`**: Matches `severity >= ERROR` and failure strings
     in `/var/log/geodashing/turnover.log` (`ERROR`, `CRITICAL`, `uv` `error:`
     startup failures, `Traceback`, `Turnover Aborted`, `RuntimeError`,
     `Execution Error`, `ModuleNotFoundError`, `SyntaxError`,
     `Permission denied`, `command not found`, `No such file or directory`, and
     `Killed`).
   - **Cloud Batch (`batch_task_logs` / `batch_agent_logs`)**: Matches
     `severity >= ERROR`, excluding transient Spot preemption retry entries
     (`exit code 50001`).
   - _Label extraction omitted intentionally_: Leaving `label_extractors` unset
     coalesces failures emitted to both `geodashing-scripts` and
     `geodashing_turnover` (or `batch_*`) into a single notification window.
2. **`Geodashing PHP & Apache Error Logs`** (`php_apache_errors`, severity
   `WARNING`, 3600s rate limit, 12h auto-close):
   - Matches `geodashing_error` entries at `severity >= WARNING`, Apache
     `mod_php` entries at `severity >= NOTICE` (covering `error_log()`,
     `PHP Notice`, `PHP Deprecated`, `PHP Warning`, and fatal/parse errors), and
     unparsed `textPayload` PHP error lines.
   - Excludes known internet scanner traffic (`AH01630`, `AH01276`, `AH10244`,
     `AH02042`, `AH02032`, `AH00126`, `AH00135`, `not found or unable to stat`)
     and benign `GoogleGroupService` idempotency or `APP_ENV=testing:` messages.
3. **`Geodashing Apache HTTP 5xx Responses`** (`http_5xx_responses`, severity
   `ERROR`, 3600s rate limit, 12h auto-close):
   - Matches `geodashing_access` entries where `httpRequest.status >= 500`,
     excluding HTTP 501 (`httpRequest.status != 501`).

#### Deploying Terraform Alerting Changes

Preview and apply infrastructure changes manually from the repository root:

```bash
terraform -chdir=terraform plan
terraform -chdir=terraform apply
```

#### Operational Notes & Known Caveats

- **Cross-Project Overlap (`lucien-vm-1`)**: Because `lucien-vm-1` still stores
  `geodashing_error` in its local `_Default` bucket, any VM-wide
  `"Webserver log alerts"` policy (`severity >= WARNING`) in `lucien-vm-1` will
  also fire on `geodashing_error` entries. To avoid duplicate emails, exclude
  `NOT logName="projects/lucien-vm-1/logs/geodashing_error"` in `lucien-vm-1`'s
  VM-level policy.
- **Cloud Batch Spot Preemptions & Scheduling**: Transient Spot preemptions
  (`exit code 50001`) are retried up to 3 times; if all retries fail with only
  `exit code 50001`, or if a job fails during pre-VM scheduling before Batch
  agent logs start, inspect job status via `gcloud batch jobs describe`.
- **Manual One-Off PHP CLI Utilities**: Interactive CLI scripts
  (`sync_mailing_list.php`, `catchup_emails.php`, `recreate_thumbnails.php`)
  report output directly to local `stdout`/`stderr` rather than Cloud Logging.
