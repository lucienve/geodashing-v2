# -----------------------------------------------------------------------------
# Google Cloud Project Services (APIs)
# -----------------------------------------------------------------------------

resource "google_project_service" "compute" {
  project            = var.project_id
  service            = "compute.googleapis.com"
  disable_on_destroy = false
}

resource "google_project_service" "batch" {
  project            = var.project_id
  service            = "batch.googleapis.com"
  disable_on_destroy = false

  depends_on = [
    google_project_service.compute,
  ]
}

resource "google_project_service" "logging" {
  project            = var.project_id
  service            = "logging.googleapis.com"
  disable_on_destroy = false
}

resource "google_project_service" "monitoring" {
  project            = var.project_id
  service            = "monitoring.googleapis.com"
  disable_on_destroy = false
}

resource "google_project_service" "storage" {
  project            = var.project_id
  service            = "storage.googleapis.com"
  disable_on_destroy = false
}

resource "google_project_service" "artifactregistry" {
  project            = var.project_id
  service            = "artifactregistry.googleapis.com"
  disable_on_destroy = false
}

resource "google_project_service" "containerfilesystem" {
  project            = var.project_id
  service            = "containerfilesystem.googleapis.com"
  disable_on_destroy = false

  depends_on = [
    google_project_service.artifactregistry,
  ]
}

# -----------------------------------------------------------------------------
# Google Cloud Storage - Media Assets Bucket
# -----------------------------------------------------------------------------

resource "google_storage_bucket" "blobs" {
  name                        = "geodashing-v2-blobs"
  location                    = "US-EAST1"
  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  force_destroy               = false

  hierarchical_namespace {
    enabled = true
  }

  autoclass {
    enabled                = true
    terminal_storage_class = "ARCHIVE"
  }

  soft_delete_policy {
    retention_duration_seconds = 604800
  }

  lifecycle {
    prevent_destroy = true
  }
}

# -----------------------------------------------------------------------------
# Google Cloud Storage - Road & Map Datasets Bucket (Ephemeral Staging)
# -----------------------------------------------------------------------------

resource "google_storage_bucket" "map_data" {
  name                        = "geodashing-v2-map-data"
  location                    = "US-EAST1"
  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false

  autoclass {
    enabled = false
  }

  versioning {
    enabled = false
  }

  soft_delete_policy {
    retention_duration_seconds = 0
  }

  lifecycle_rule {
    action {
      type = "AbortIncompleteMultipartUpload"
    }
    condition {
      age = 7
    }
  }

  lifecycle_rule {
    action {
      type = "Delete"
    }
    condition {
      age        = 7
      with_state = "LIVE"
    }
  }

  lifecycle_rule {
    action {
      type = "Delete"
    }
    condition {
      days_since_noncurrent_time = 1
      with_state                 = "ARCHIVED"
    }
  }

  lifecycle {
    prevent_destroy = true
  }
}

# -----------------------------------------------------------------------------
# Cloud Storage Bucket IAM Bindings (Non-authoritative)
# -----------------------------------------------------------------------------

# Public read access for dashpoint visit photos and thumbnails
resource "google_storage_bucket_iam_member" "blobs_public_viewer" {
  bucket = google_storage_bucket.blobs.name
  role   = "roles/storage.objectViewer"
  member = "allUsers"
}

# Full object administration for backend uploader service account
resource "google_storage_bucket_iam_member" "uploader_admin" {
  bucket = google_storage_bucket.blobs.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.geodashing_uploader.email}"
}

# Full object administration on road/map data bucket for backend service account
resource "google_storage_bucket_iam_member" "map_data_uploader_admin" {
  bucket = google_storage_bucket.map_data.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.geodashing_uploader.email}"
}

# -----------------------------------------------------------------------------
# Service Accounts & Project IAM Bindings
# -----------------------------------------------------------------------------

resource "google_service_account" "geodashing_uploader" {
  account_id   = "geodashing-uploader"
  display_name = "Geodashing Service Account"
  description  = "Geodashing Email and GCS storage access"
}

# Vertex AI / Gemini user role for server-side AI summary generation
resource "google_project_iam_member" "uploader_aiplatform_user" {
  project = var.project_id
  role    = "roles/aiplatform.user"
  member  = "serviceAccount:${google_service_account.geodashing_uploader.email}"
}

# Cloud Batch agent reporter role for road and water dataset preparation
resource "google_project_iam_member" "uploader_batch_reporter" {
  project = var.project_id
  role    = "roles/batch.agentReporter"
  member  = "serviceAccount:${google_service_account.geodashing_uploader.email}"
}

# Cloud Logging writer role for road and water dataset preparation
resource "google_project_iam_member" "uploader_log_writer" {
  project = var.project_id
  role    = "roles/logging.logWriter"
  member  = "serviceAccount:${google_service_account.geodashing_uploader.email}"
}

# Cloud Monitoring metric writer role for Cloud Batch VM telemetry
resource "google_project_iam_member" "uploader_metric_writer" {
  project = var.project_id
  role    = "roles/monitoring.metricWriter"
  member  = "serviceAccount:${google_service_account.geodashing_uploader.email}"
}

# -----------------------------------------------------------------------------
# Google Artifact Registry - Cloud Batch Container Images
# -----------------------------------------------------------------------------

resource "google_artifact_registry_repository" "batch" {
  location      = var.region
  repository_id = "batch"
  description   = "Container images for Geodashing Cloud Batch jobs"
  format        = "DOCKER"

  cleanup_policies {
    id     = "delete-untagged"
    action = "DELETE"

    condition {
      tag_state = "UNTAGGED"
    }
  }

  cleanup_policies {
    id     = "delete-older-than-14d"
    action = "DELETE"

    condition {
      tag_state  = "ANY"
      older_than = "1209600s"
    }
  }

  depends_on = [
    google_project_service.artifactregistry,
  ]
}

# Reader access on the batch repository for the batch VM service account
resource "google_artifact_registry_repository_iam_member" "uploader_batch_reader" {
  project    = var.project_id
  location   = google_artifact_registry_repository.batch.location
  repository = google_artifact_registry_repository.batch.name
  role       = "roles/artifactregistry.reader"
  member     = "serviceAccount:${google_service_account.geodashing_uploader.email}"
}

# -----------------------------------------------------------------------------
# Google Cloud API Keys
# -----------------------------------------------------------------------------

# API Key for Gemini / Generative Language API
resource "google_apikeys_key" "backend_processing" {
  name         = "a7f2aab3-6a7b-448b-92b0-c14afcf65fe4"
  display_name = "Backend processing"
  project      = var.project_number

  restrictions {
    api_targets {
      service = "generativelanguage.googleapis.com"
    }
  }
}

# API Key for Backend Maps Services (Geocoding, Timezone, Elevation) restricted to host IP
resource "google_apikeys_key" "backend_api_key" {
  name         = "02c51582-f7d5-4b90-ade8-bfb3a1eb652c"
  display_name = "Backend API Key"
  project      = var.project_number

  restrictions {
    api_targets {
      service = "geocoding-backend.googleapis.com"
    }

    api_targets {
      service = "timezone-backend.googleapis.com"
    }

    api_targets {
      service = "elevation-backend.googleapis.com"
    }

    server_key_restrictions {
      allowed_ips = ["35.211.240.85"]
    }
  }
}

# API Key for Client-Side Maps UI restricted to authorized web referrers
resource "google_apikeys_key" "ui_api_key" {
  name         = "5b387efe-d0ea-4246-b7cf-09193bff1dea"
  display_name = "UI API Key"
  project      = var.project_number

  restrictions {
    api_targets {
      service = "maps-backend.googleapis.com"
    }

    browser_key_restrictions {
      allowed_referrers = [
        "*geodashing.org/*",
      ]
    }
  }
}

# -----------------------------------------------------------------------------
# Google Cloud Logging - Dedicated 90-Day Geodashing Log Bucket & Routing
# -----------------------------------------------------------------------------

locals {
  geodashing_log_filter = "logName =~ \"^projects/[^/]+/logs/(geodashing_access|geodashing_error|geodashing_turnover|geodashing-scripts|batch_.*)$\" OR resource.type = \"batch.googleapis.com/Job\""
}

resource "google_logging_project_bucket_config" "geodashing" {
  project        = var.project_id
  location       = "global"
  bucket_id      = "geodashing"
  retention_days = 90
  description    = "Dedicated log bucket for Geodashing V2 Apache, PHP, Python scripts, and Cloud Batch logs (90-day retention)"

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [
    google_project_service.logging,
  ]
}

resource "google_logging_project_sink" "geodashing_bucket" {
  name        = "geodashing-log-bucket"
  project     = var.project_id
  destination = "logging.googleapis.com/projects/${var.project_id}/locations/${google_logging_project_bucket_config.geodashing.location}/buckets/${google_logging_project_bucket_config.geodashing.bucket_id}"
  filter      = local.geodashing_log_filter
  description = "Routes Geodashing application, Apache, turnover, and Cloud Batch logs into the 90-day geodashing bucket"

  depends_on = [
    google_project_service.logging,
  ]
}

resource "google_logging_project_exclusion" "geodashing_default" {
  name        = "exclude-geodashing-from-default"
  project     = var.project_id
  description = "Prevents duplicating Geodashing logs in _Default after routing them to the 90-day geodashing bucket"
  filter      = local.geodashing_log_filter

  depends_on = [
    google_logging_project_sink.geodashing_bucket,
  ]
}

# -----------------------------------------------------------------------------
# Google Cloud Monitoring - Alerting & Notification Channels
# -----------------------------------------------------------------------------

resource "google_monitoring_notification_channel" "admin_email" {
  project      = var.project_id
  display_name = "Geodashing Admin Email"
  type         = "email"

  labels = {
    email_address = var.alert_notification_email
  }

  depends_on = [
    google_project_service.monitoring,
  ]
}

resource "google_monitoring_alert_policy" "script_failures" {
  project      = var.project_id
  display_name = "Geodashing Script & Turnover Failures"
  combiner     = "OR"
  severity     = "ERROR"
  enabled      = true

  conditions {
    display_name = "Geodashing script, turnover, or Cloud Batch failure"

    condition_matched_log {
      filter = trimspace(<<-EOT
        (
          logName = "projects/${var.project_id}/logs/geodashing-scripts"
          AND severity >= ERROR
          AND NOT labels.environment = "development"
        )
        OR (
          logName =~ "^projects/[^/]+/logs/geodashing_turnover$"
          AND (
            severity >= ERROR
            OR textPayload =~ "(\\b(ERROR|CRITICAL)\\b|(^|\\s)error:|Traceback|Turnover Aborted|RuntimeError|Execution Error|ModuleNotFoundError|SyntaxError|Permission denied|command not found|No such file or directory|\\bKilled\\b)"
            OR jsonPayload.message =~ "(\\b(ERROR|CRITICAL)\\b|(^|\\s)error:|Traceback|Turnover Aborted|RuntimeError|Execution Error|ModuleNotFoundError|SyntaxError|Permission denied|command not found|No such file or directory|\\bKilled\\b)"
          )
        )
        OR (
          logName =~ "^projects/${var.project_id}/logs/batch_(task|agent)_logs$"
          AND severity >= ERROR
          AND NOT textPayload =~ "exit code 50001"
          AND NOT jsonPayload.message =~ "exit code 50001"
        )
      EOT
      )
    }
  }

  alert_strategy {
    auto_close           = "21600s"
    notification_prompts = ["OPENED"]

    notification_rate_limit {
      period = "300s"
    }
  }

  notification_channels = [
    google_monitoring_notification_channel.admin_email.name,
  ]

  documentation {
    mime_type = "text/markdown"
    content = trimspace(<<-EOT
      A Geodashing backend Python script, monthly turnover cron job, or Cloud Batch dataset job reported an error.

      Inspect the `geodashing` log bucket in Cloud Logging (`geodashing-scripts`, `geodashing_turnover`, `batch_task_logs`, or `batch_agent_logs`) for the full error message and traceback.
    EOT
    )
  }

  depends_on = [
    google_project_service.monitoring,
    google_logging_project_sink.geodashing_bucket,
  ]
}

resource "google_monitoring_alert_policy" "php_apache_errors" {
  project      = var.project_id
  display_name = "Geodashing PHP & Apache Error Logs"
  combiner     = "OR"
  severity     = "WARNING"
  enabled      = true

  conditions {
    display_name = "Actionable PHP or Apache error log entry"

    condition_matched_log {
      filter = trimspace(<<-EOT
        logName =~ "^projects/[^/]+/logs/geodashing_error$"
        AND (
          severity >= WARNING
          OR (
            jsonPayload.module = "php"
            AND severity >= NOTICE
          )
          OR textPayload =~ "PHP (Notice|Deprecated|Warning|Fatal error|Parse error|Uncaught)"
        )
        AND NOT jsonPayload.message =~ "(AH01630|AH01276|AH10244|AH02042|AH02032|AH00126|AH00135|not found or unable to stat|GoogleGroupService: \\S+ (is already a member of|is not in)|APP_ENV=testing:)"
        AND NOT textPayload =~ "(AH01630|AH01276|AH10244|AH02042|AH02032|AH00126|AH00135|not found or unable to stat|GoogleGroupService: \\S+ (is already a member of|is not in)|APP_ENV=testing:)"
      EOT
      )

      label_extractors = {
        apache_module = "EXTRACT(jsonPayload.module)"
      }
    }
  }

  alert_strategy {
    auto_close           = "43200s"
    notification_prompts = ["OPENED"]

    notification_rate_limit {
      period = "3600s"
    }
  }

  notification_channels = [
    google_monitoring_notification_channel.admin_email.name,
  ]

  documentation {
    mime_type = "text/markdown"
    content = trimspace(<<-EOT
      An actionable PHP or Apache log entry was recorded in `geodashing_error`.

      - **Apache Module**: `$${log.extracted_label.apache_module}`

      Inspect `logName="projects/lucien-vm-1/logs/geodashing_error"` in the `geodashing` log bucket for details.
    EOT
    )
  }

  depends_on = [
    google_project_service.monitoring,
    google_logging_project_sink.geodashing_bucket,
  ]
}

resource "google_monitoring_alert_policy" "http_5xx_responses" {
  project      = var.project_id
  display_name = "Geodashing Apache HTTP 5xx Responses"
  combiner     = "OR"
  severity     = "ERROR"
  enabled      = true

  conditions {
    display_name = "Apache HTTP 5xx access log entry"

    condition_matched_log {
      filter = trimspace(<<-EOT
        logName =~ "^projects/[^/]+/logs/geodashing_access$"
        AND httpRequest.status >= 500
        AND httpRequest.status != 501
      EOT
      )

      label_extractors = {
        http_status = "EXTRACT(httpRequest.status)"
      }
    }
  }

  alert_strategy {
    auto_close           = "43200s"
    notification_prompts = ["OPENED"]

    notification_rate_limit {
      period = "3600s"
    }
  }

  notification_channels = [
    google_monitoring_notification_channel.admin_email.name,
  ]

  documentation {
    mime_type = "text/markdown"
    content = trimspace(<<-EOT
      Apache served an HTTP 5xx response on Geodashing.

      - **HTTP Status**: `$${log.extracted_label.http_status}`

      Inspect `geodashing_access` and correlated `geodashing_error` entries in the `geodashing` log bucket.
    EOT
    )
  }

  depends_on = [
    google_project_service.monitoring,
    google_logging_project_sink.geodashing_bucket,
  ]
}

resource "google_monitoring_alert_policy" "maps_api_usage_spike" {
  project      = var.project_id
  display_name = "Geodashing Maps API Usage Spike"
  combiner     = "OR"
  severity     = "WARNING"
  enabled      = true

  conditions {
    display_name = "Maps JavaScript API HTTP 200 loads above 200 per hour"

    condition_threshold {
      filter = trimspace(<<-EOT
        metric.type = "serviceruntime.googleapis.com/api/request_count"
        AND resource.type = "consumed_api"
        AND resource.label.service = "maps-backend.googleapis.com"
        AND metric.label.response_code = "200"
      EOT
      )

      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 200

      aggregations {
        alignment_period     = "3600s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
      }

      trigger {
        count = 1
      }
    }
  }

  alert_strategy {
    auto_close           = "43200s"
    notification_prompts = ["OPENED"]
  }

  notification_channels = [
    google_monitoring_notification_channel.admin_email.name,
  ]

  documentation {
    mime_type = "text/markdown"
    content = trimspace(<<-EOT
      Maps JavaScript API (`maps-backend.googleapis.com`) exceeded 200 successful Dynamic Maps loads within a 1-hour window.

      Normal production traffic averages ~11 loads/day. Inspect Cloud Monitoring (`serviceruntime.googleapis.com/api/request_count`) and Apache access logs (`geodashing_access`) to identify unexpected CI/E2E runs, crawler storms, or client reload loops.
    EOT
    )
  }

  depends_on = [
    google_project_service.monitoring,
  ]
}
