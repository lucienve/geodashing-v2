"""Shared structured console and Google Cloud Logging utilities for backend scripts."""

import atexit
import collections.abc
import configparser
import contextlib
import dataclasses
import logging
import os
import socket
import sys

import google.api_core.exceptions
import google.auth
import google.auth.credentials
import google.auth.exceptions
import google.cloud.logging
import google.cloud.logging.handlers
import google.cloud.logging_v2.handlers.transports
import google.cloud.logging_v2.resource
import google.oauth2.service_account

DEFAULT_CLOUD_LOG_NAME = "geodashing-scripts"
DEFAULT_PROJECT_ID = "geodashing-v2"
DEFAULT_COMPONENT = "backend-scripts"
CLOUD_FLUSH_GRACE_PERIOD_S = 2.0
LOGGING_SCOPE = "https://www.googleapis.com/auth/logging.write"
PACKAGE_LOGGER_NAME = "backend.scripts"


@dataclasses.dataclass
class _LoggingState:
    """Tracks managed logging handlers and shutdown registration."""

    managed_handlers: list[logging.Handler] = dataclasses.field(
        default_factory=list)
    atexit_registered: bool = False


_STATE = _LoggingState()


class _BoundedBackgroundTransport(
        google.cloud.logging_v2.handlers.transports.BackgroundThreadTransport):
    """BackgroundThreadTransport with a bounded flush grace period on exit."""

    def __init__(
        self,
        client: google.cloud.logging.Client,
        name: str,
        *,
        grace_period: float = CLOUD_FLUSH_GRACE_PERIOD_S,
        resource: google.cloud.logging_v2.resource.Resource | None = None,
    ) -> None:
        if resource is None:
            super().__init__(
                client,
                name,
                grace_period=grace_period,
            )
        else:
            super().__init__(
                client,
                name,
                grace_period=grace_period,
                resource=resource,
            )


def _is_cloud_logging_disabled() -> bool:
    """Returns True when running in tests or with Cloud Logging explicitly disabled."""
    if os.environ.get("APP_ENV") == "testing":
        return True
    if "PYTEST_CURRENT_TEST" in os.environ:
        return True
    disable_flag = os.environ.get("GEODASHING_DISABLE_CLOUD_LOGGING",
                                  "").strip().lower()
    return disable_flag in {"1", "true", "yes"}


def _resolve_default_config_path() -> str:
    """Resolves the default backend/config.ini path relative to this module."""
    current_dir = os.path.dirname(os.path.abspath(__file__))
    return os.path.abspath(os.path.join(current_dir, "../config.ini"))


def _read_logging_config(config_path: str) -> dict[str, str]:
    """Reads logging, project, and credential settings from config.ini safely.

    Args:
        config_path: Path to backend/config.ini.

    Returns:
        Dictionary containing normalized `project_id`, `environment`, and
        `credentials_path` strings (empty strings when unset or unreadable).
    """
    result = {
        "project_id": "",
        "environment": os.environ.get("APP_ENV", "").strip(),
        "credentials_path": "",
    }
    if not os.path.exists(config_path):
        return result

    parser = configparser.ConfigParser()
    try:
        parser.read(config_path, encoding="utf-8")
    except (configparser.Error, OSError):
        return result

    cloud_project_id = parser.get("logging",
                                  "CLOUD_LOGGING_PROJECT_ID",
                                  fallback="").strip('"\' ')
    if cloud_project_id:
        result["project_id"] = cloud_project_id
    elif parser.has_option("gemini", "GEMINI_PROJECT_ID"):
        result["project_id"] = parser.get("gemini",
                                          "GEMINI_PROJECT_ID").strip('"\' ')

    if parser.has_option("logging", "LOGGING_ENVIRONMENT"):
        env_val = parser.get("logging", "LOGGING_ENVIRONMENT").strip('"\' ')
        if env_val:
            result["environment"] = env_val

    if parser.has_option("mail", "GOOGLE_APPLICATION_CREDENTIALS"):
        result["credentials_path"] = parser.get(
            "mail", "GOOGLE_APPLICATION_CREDENTIALS").strip('"\' ')

    return result


def _resolve_credentials_path(explicit_path: str | None,
                              config_cred_path: str) -> str | None:
    """Resolves a credentials file path from explicit args, config.ini, or env.

    Relative paths are checked against the current working directory first and
    then against the repository root so scripts run reliably from any CWD.
    """
    raw_candidates = (
        explicit_path or "",
        config_cred_path,
        os.environ.get("GOOGLE_APPLICATION_CREDENTIALS", ""),
    )
    candidate = next(
        (item.strip('"\' ') for item in raw_candidates if item.strip('"\' ')),
        "",
    )
    if not candidate:
        return None

    if os.path.isabs(candidate) or os.path.exists(candidate):
        return candidate

    repo_root = os.path.abspath(
        os.path.join(os.path.dirname(os.path.abspath(__file__)), "../.."))
    repo_relative = os.path.join(repo_root, candidate)
    if os.path.exists(repo_relative):
        return repo_relative

    return candidate


def _build_cloud_labels(script_name: str, environment: str) -> dict[str, str]:
    """Builds standard structured labels for Cloud Logging entries."""
    batch_job_id = os.environ.get("BATCH_JOB_ID", "").strip()
    env_label = "cloud-batch" if batch_job_id else (environment
                                                    or "production")
    labels = {
        "script": script_name,
        "component": DEFAULT_COMPONENT,
        "host": socket.gethostname(),
        "environment": env_label,
    }
    if batch_job_id:
        labels["batch_job_id"] = batch_job_id
    return labels


def _load_credentials_and_project(
    explicit_cred_path: str | None,
    parsed_config: dict[str, str],
) -> tuple[google.auth.credentials.Credentials, str]:
    """Loads Google Cloud credentials and resolves the target GCP project ID."""
    resolved_path = _resolve_credentials_path(
        explicit_cred_path, parsed_config["credentials_path"])

    creds: google.auth.credentials.Credentials
    default_project: str | None = None

    if resolved_path and os.path.exists(resolved_path):
        sa_creds = (google.oauth2.service_account.Credentials.
                    from_service_account_file(
                        resolved_path,
                        scopes=[LOGGING_SCOPE],
                    ))
        creds = sa_creds
        default_project = sa_creds.project_id
    elif resolved_path:
        raise FileNotFoundError(
            f"Configured Google credentials file not found at '{resolved_path}'"
        )
    else:
        creds, default_project = google.auth.default(scopes=[LOGGING_SCOPE])

    project_id = parsed_config[
        "project_id"] or default_project or DEFAULT_PROJECT_ID
    return creds, project_id


def _create_cloud_handler(
    script_name: str,
    config_path: str,
    credentials_path: str | None,
    cloud_level: int,
    fallback_logger: logging.Logger,
) -> logging.Handler | None:
    """Initializes a CloudLoggingHandler, failing gracefully if unavailable."""
    parsed_config = _read_logging_config(config_path)
    try:
        creds, project_id = _load_credentials_and_project(
            credentials_path, parsed_config)
        client = google.cloud.logging.Client(project=project_id,
                                             credentials=creds)
        labels = _build_cloud_labels(script_name, parsed_config["environment"])
        handler = google.cloud.logging.handlers.CloudLoggingHandler(
            client,
            name=DEFAULT_CLOUD_LOG_NAME,
            transport=_BoundedBackgroundTransport,
            labels=labels,
        )
        handler.setLevel(cloud_level)
        return handler
    except (
            OSError,
            ValueError,
            RuntimeError,
            google.auth.exceptions.GoogleAuthError,
            google.api_core.exceptions.GoogleAPIError,
    ) as exc:
        fallback_logger.warning(
            "Cloud Logging disabled for '%s'; continuing with console logging only: %s",
            script_name,
            exc,
        )
        return None


def _detach_managed_handlers() -> None:
    """Flushes, closes, and detaches any previously configured managed handlers."""
    handled_errors = (
        OSError,
        RuntimeError,
        ValueError,
        google.auth.exceptions.GoogleAuthError,
        google.api_core.exceptions.GoogleAPIError,
    )
    package_logger = logging.getLogger(PACKAGE_LOGGER_NAME)
    for handler in list(_STATE.managed_handlers):
        try:
            handler.flush()
        except handled_errors:
            pass
        try:
            handler.close()
        except handled_errors:
            pass
        if handler in package_logger.handlers:
            package_logger.removeHandler(handler)
    _STATE.managed_handlers.clear()


def shutdown_logging() -> None:
    """Flushes and closes all managed logging handlers cleanly before exit."""
    _detach_managed_handlers()


def get_script_logger(script_name: str) -> logging.Logger:
    """Returns the logger scoped under `backend.scripts.<script_name>`.

    Using an explicit script name instead of `__name__` ensures log records
    still route through `backend.scripts` handlers when a script is executed
    as `__main__`.
    """
    return logging.getLogger(f"{PACKAGE_LOGGER_NAME}.{script_name}")


def configure_script_logging(
    script_name: str,
    config_path: str | None = None,
    *,
    console_level: int = logging.INFO,
    cloud_level: int = logging.INFO,
    credentials_path: str | None = None,
) -> logging.Logger:
    """Configures structured stderr and Google Cloud Logging for a backend script.

    Idempotently replaces any previously attached managed handlers on the
    `backend.scripts` logger hierarchy while keeping `propagate = True` so
    test frameworks (such as `pytest` `caplog`) continue receiving records.

    Args:
        script_name: Logical script identifier used in logger names and Cloud
            Logging `script` labels (e.g., `"game_utils"`).
        config_path: Optional path to `backend/config.ini`. Defaults to
            `../config.ini` resolved relative to this module.
        console_level: Minimum severity level emitted to `sys.stderr`.
        cloud_level: Minimum severity level sent to Google Cloud Logging.
        credentials_path: Optional explicit path to a service account JSON key.

    Returns:
        Configured `logging.Logger` scoped to `backend.scripts.<script_name>`.
    """
    _detach_managed_handlers()

    resolved_config_path = config_path or _resolve_default_config_path()
    package_logger = logging.getLogger(PACKAGE_LOGGER_NAME)
    package_logger.setLevel(min(console_level, cloud_level))
    package_logger.propagate = True

    console_handler = logging.StreamHandler(sys.stderr)
    console_handler.setLevel(console_level)
    console_handler.setFormatter(
        logging.Formatter(
            fmt="%(asctime)s %(levelname)s [%(name)s] %(message)s",
            datefmt="%Y-%m-%dT%H:%M:%S%z",
        ))
    package_logger.addHandler(console_handler)
    _STATE.managed_handlers.append(console_handler)

    script_logger = get_script_logger(script_name)

    if not _is_cloud_logging_disabled():
        cloud_handler = _create_cloud_handler(
            script_name=script_name,
            config_path=resolved_config_path,
            credentials_path=credentials_path,
            cloud_level=cloud_level,
            fallback_logger=script_logger,
        )
        if cloud_handler is not None:
            package_logger.addHandler(cloud_handler)
            _STATE.managed_handlers.append(cloud_handler)

    if not _STATE.atexit_registered:
        atexit.register(shutdown_logging)
        _STATE.atexit_registered = True

    return script_logger


@contextlib.contextmanager
def script_logging(
    script_name: str,
    config_path: str | None = None,
    *,
    console_level: int = logging.INFO,
    cloud_level: int = logging.INFO,
    credentials_path: str | None = None,
) -> collections.abc.Iterator[logging.Logger]:
    """Context manager configuring script logging and flushing handlers on exit.

    Logs any unhandled `Exception` at `ERROR` severity with traceback before
    re-raising and flushing handlers so unexpected script crashes reach Cloud
    Logging.
    """
    logger = configure_script_logging(
        script_name,
        config_path,
        console_level=console_level,
        cloud_level=cloud_level,
        credentials_path=credentials_path,
    )
    try:
        yield logger
    except Exception:
        logger.exception("Unhandled exception in script '%s'", script_name)
        raise
    finally:
        shutdown_logging()
