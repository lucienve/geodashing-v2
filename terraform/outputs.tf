output "bucket_name" {
  description = "The name of the GCS bucket storing user media assets."
  value       = google_storage_bucket.blobs.name
}

output "bucket_url" {
  description = "The storage URL of the media bucket."
  value       = google_storage_bucket.blobs.url
}

output "map_data_bucket_name" {
  description = "The name of the GCS bucket storing road and map datasets."
  value       = google_storage_bucket.map_data.name
}

output "map_data_bucket_url" {
  description = "The storage URL of the road and map datasets bucket."
  value       = google_storage_bucket.map_data.url
}

output "service_account_email" {
  description = "The email address of the uploader service account."
  value       = google_service_account.geodashing_uploader.email
}

output "batch_artifact_registry_url" {
  description = "The repository URL for Cloud Batch container images in Artifact Registry."
  value       = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.batch.repository_id}"
}

output "backend_processing_key_id" {
  description = "The resource ID of the Gemini Backend Processing API key."
  value       = google_apikeys_key.backend_processing.id
}

output "backend_api_key_id" {
  description = "The resource ID of the Backend Maps API key."
  value       = google_apikeys_key.backend_api_key.id
}

output "ui_api_key_id" {
  description = "The resource ID of the UI Maps API key."
  value       = google_apikeys_key.ui_api_key.id
}

output "geodashing_log_bucket_id" {
  description = "The bucket ID of the dedicated 90-day Geodashing Cloud Logging bucket."
  value       = google_logging_project_bucket_config.geodashing.bucket_id
}

output "geodashing_log_bucket_name" {
  description = "The full resource name of the dedicated 90-day Geodashing Cloud Logging bucket."
  value       = google_logging_project_bucket_config.geodashing.name
}

output "alert_notification_channel_name" {
  description = "The resource name of the admin email Cloud Monitoring notification channel."
  value       = google_monitoring_notification_channel.admin_email.name
}

output "script_failures_alert_policy_name" {
  description = "The resource name of the script, turnover, and Cloud Batch failures alert policy."
  value       = google_monitoring_alert_policy.script_failures.name
}

output "php_apache_errors_alert_policy_name" {
  description = "The resource name of the PHP and Apache error logs alert policy."
  value       = google_monitoring_alert_policy.php_apache_errors.name
}

output "http_5xx_responses_alert_policy_name" {
  description = "The resource name of the Apache HTTP 5xx responses alert policy."
  value       = google_monitoring_alert_policy.http_5xx_responses.name
}

output "maps_api_usage_spike_alert_policy_name" {
  description = "The resource name of the Maps JavaScript API usage spike warning alert policy."
  value       = google_monitoring_alert_policy.maps_api_usage_spike.name
}
