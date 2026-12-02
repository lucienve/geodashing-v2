"""Unit tests for the shared logging_utils module."""

import collections.abc
import contextlib
import logging
import pathlib
import runpy
import sys
import unittest.mock

import google.api_core.exceptions
import google.auth.credentials
import google.auth.exceptions
import google.cloud.logging
import google.cloud.logging.handlers
import google.oauth2.service_account
import pytest

import backend.scripts.logging_utils


@pytest.fixture(autouse=True)
def _cleanup_logging_handlers() -> collections.abc.Iterator[None]:
    """Ensures managed logging handlers are detached after each test."""
    try:
        yield
    finally:
        backend.scripts.logging_utils.shutdown_logging()


def _enable_cloud_logging_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """Clears test environment flags so Cloud Logging initialization executes."""
    monkeypatch.delenv("APP_ENV", raising=False)
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
    monkeypatch.delenv("GEODASHING_DISABLE_CLOUD_LOGGING", raising=False)
    monkeypatch.delenv("GOOGLE_APPLICATION_CREDENTIALS", raising=False)
    monkeypatch.delenv("BATCH_JOB_ID", raising=False)


def test_testing_env_skips_cloud_logging(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: pathlib.Path,
) -> None:
    """Verify Cloud Logging is skipped under APP_ENV=testing or disable flags."""
    config_file = tmp_path / "config.ini"
    config_file.write_text("[logging]\nCLOUD_LOGGING_PROJECT_ID = demo\n",
                           encoding="utf-8")

    with unittest.mock.patch(
            "google.cloud.logging.Client",
            autospec=True,
    ) as mock_client:
        # PYTEST_CURRENT_TEST is active by default during pytest runs.
        logger = backend.scripts.logging_utils.configure_script_logging(
            "test_script",
            str(config_file),
        )
        assert logger.name == "backend.scripts.test_script"
        mock_client.assert_not_called()

        monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
        monkeypatch.setenv("APP_ENV", "testing")
        backend.scripts.logging_utils.configure_script_logging(
            "test_script",
            str(config_file),
        )
        mock_client.assert_not_called()

        monkeypatch.setenv("APP_ENV", "production")
        monkeypatch.setenv("GEODASHING_DISABLE_CLOUD_LOGGING", "1")
        backend.scripts.logging_utils.configure_script_logging(
            "test_script",
            str(config_file),
        )
        mock_client.assert_not_called()


def test_config_credentials_and_project_precedence(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: pathlib.Path,
) -> None:
    """Verify service account loading and project ID precedence from config.ini."""
    _enable_cloud_logging_env(monkeypatch)

    cred_file = tmp_path / "sa.json"
    cred_file.write_text("{}", encoding="utf-8")

    config_file = tmp_path / "config.ini"
    config_file.write_text(
        "[mail]\n"
        f'GOOGLE_APPLICATION_CREDENTIALS = "{cred_file}"\n'
        "[gemini]\n"
        'GEMINI_PROJECT_ID = "gemini-fallback-project"\n'
        "[logging]\n"
        'CLOUD_LOGGING_PROJECT_ID = "geodashing-v2"\n'
        'LOGGING_ENVIRONMENT = "staging"\n',
        encoding="utf-8",
    )

    mock_creds = unittest.mock.MagicMock(
        spec=google.oauth2.service_account.Credentials)
    mock_creds.project_id = "sa-project"
    mock_client = unittest.mock.MagicMock(spec=google.cloud.logging.Client)
    mock_handler = unittest.mock.MagicMock(
        spec=google.cloud.logging.handlers.CloudLoggingHandler)
    mock_handler.level = logging.INFO

    with unittest.mock.patch(
            "google.oauth2.service_account.Credentials.from_service_account_file",
            return_value=mock_creds,
            autospec=True,
    ) as mock_from_file, unittest.mock.patch(
            "google.cloud.logging.Client",
            return_value=mock_client,
            autospec=True,
    ) as mock_client_cls, unittest.mock.patch(
            "google.cloud.logging.handlers.CloudLoggingHandler",
            return_value=mock_handler,
            autospec=True,
    ) as mock_handler_cls, unittest.mock.patch(
            "socket.gethostname",
            return_value="vm2019-vpc",
            autospec=True,
    ):
        backend.scripts.logging_utils.configure_script_logging(
            "game_utils",
            str(config_file),
        )

    mock_from_file.assert_called_once_with(
        str(cred_file),
        scopes=[backend.scripts.logging_utils.LOGGING_SCOPE],
    )
    mock_client_cls.assert_called_once_with(
        project="geodashing-v2",
        credentials=mock_creds,
    )
    mock_handler_cls.assert_called_once()
    call_kwargs = mock_handler_cls.call_args.kwargs
    assert call_kwargs["name"] == "geodashing-scripts"
    assert call_kwargs["labels"] == {
        "script": "game_utils",
        "component": "backend-scripts",
        "host": "vm2019-vpc",
        "environment": "staging",
    }
    mock_handler.setLevel.assert_called_once_with(logging.INFO)


def test_explicit_credentials_and_gemini_project_fallback(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: pathlib.Path,
) -> None:
    """Verify explicit credentials_path overrides config and GEMINI_PROJECT_ID fallback."""
    _enable_cloud_logging_env(monkeypatch)

    explicit_cred = tmp_path / "explicit.json"
    explicit_cred.write_text("{}", encoding="utf-8")
    config_file = tmp_path / "config.ini"
    config_file.write_text(
        "[gemini]\nGEMINI_PROJECT_ID = gemini-proj\n",
        encoding="utf-8",
    )

    mock_creds = unittest.mock.MagicMock(
        spec=google.oauth2.service_account.Credentials)
    mock_creds.project_id = "sa-proj"
    mock_client = unittest.mock.MagicMock(spec=google.cloud.logging.Client)
    mock_handler = unittest.mock.MagicMock(
        spec=google.cloud.logging.handlers.CloudLoggingHandler)
    mock_handler.level = logging.WARNING

    with unittest.mock.patch(
            "google.oauth2.service_account.Credentials.from_service_account_file",
            return_value=mock_creds,
            autospec=True,
    ) as mock_from_file, unittest.mock.patch(
            "google.cloud.logging.Client",
            return_value=mock_client,
            autospec=True,
    ) as mock_client_cls, unittest.mock.patch(
            "google.cloud.logging.handlers.CloudLoggingHandler",
            return_value=mock_handler,
            autospec=True,
    ):
        backend.scripts.logging_utils.configure_script_logging(
            "prepare_water",
            str(config_file),
            console_level=logging.WARNING,
            cloud_level=logging.WARNING,
            credentials_path=str(explicit_cred),
        )

    mock_from_file.assert_called_once_with(
        str(explicit_cred),
        scopes=[backend.scripts.logging_utils.LOGGING_SCOPE],
    )
    mock_client_cls.assert_called_once_with(
        project="gemini-proj",
        credentials=mock_creds,
    )
    mock_handler.setLevel.assert_called_once_with(logging.WARNING)


def test_adc_fallback_and_cloud_batch_labels(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: pathlib.Path,
) -> None:
    """Verify ADC fallback and BATCH_JOB_ID labeling for Cloud Batch jobs."""
    _enable_cloud_logging_env(monkeypatch)
    monkeypatch.setenv("BATCH_JOB_ID", "prepare-osm-roads-20261201")

    missing_config = tmp_path / "nonexistent.ini"
    mock_creds = unittest.mock.MagicMock(
        spec=google.auth.credentials.Credentials)
    mock_client = unittest.mock.MagicMock(spec=google.cloud.logging.Client)
    mock_handler = unittest.mock.MagicMock(
        spec=google.cloud.logging.handlers.CloudLoggingHandler)
    mock_handler.level = logging.INFO

    with unittest.mock.patch(
            "google.auth.default",
            return_value=(mock_creds, None),
            autospec=True,
    ) as mock_adc, unittest.mock.patch(
            "google.cloud.logging.Client",
            return_value=mock_client,
            autospec=True,
    ) as mock_client_cls, unittest.mock.patch(
            "google.cloud.logging.handlers.CloudLoggingHandler",
            return_value=mock_handler,
            autospec=True,
    ) as mock_handler_cls, unittest.mock.patch(
            "socket.gethostname",
            return_value="batch-worker-1",
            autospec=True,
    ):
        backend.scripts.logging_utils.configure_script_logging(
            "prepare_roads",
            str(missing_config),
        )

    mock_adc.assert_called_once_with(
        scopes=[backend.scripts.logging_utils.LOGGING_SCOPE])
    mock_client_cls.assert_called_once_with(
        project="geodashing-v2",
        credentials=mock_creds,
    )
    assert mock_handler_cls.call_args.kwargs["labels"] == {
        "script": "prepare_roads",
        "component": "backend-scripts",
        "host": "batch-worker-1",
        "environment": "cloud-batch",
        "batch_job_id": "prepare-osm-roads-20261201",
    }


def test_cloud_logging_auth_failure_graceful_fallback(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: pathlib.Path,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify credential/API initialization errors fall back to console logging."""
    _enable_cloud_logging_env(monkeypatch)
    missing_config = tmp_path / "nonexistent.ini"

    with caplog.at_level(logging.WARNING, logger="backend.scripts"):
        with unittest.mock.patch(
                "google.auth.default",
                side_effect=google.auth.exceptions.DefaultCredentialsError(
                    "no ADC"),
                autospec=True,
        ):
            logger = backend.scripts.logging_utils.configure_script_logging(
                "seed_major_cities",
                str(missing_config),
            )
            logger.info("Still logging locally")

    assert "Cloud Logging disabled for 'seed_major_cities'" in caplog.text
    package_logger = logging.getLogger(
        backend.scripts.logging_utils.PACKAGE_LOGGER_NAME)
    assert len(package_logger.handlers) == 1


def test_idempotent_reconfiguration_and_caplog_propagation(
    caplog: pytest.LogCaptureFixture,
    tmp_path: pathlib.Path,
) -> None:
    """Verify repeated configuration does not stack handlers and preserves propagate."""
    config_file = tmp_path / "config.ini"
    package_logger = logging.getLogger(
        backend.scripts.logging_utils.PACKAGE_LOGGER_NAME)

    backend.scripts.logging_utils.configure_script_logging(
        "generate_game", str(config_file))
    first_count = len(package_logger.handlers)
    assert first_count == 1
    assert package_logger.propagate is True

    logger = backend.scripts.logging_utils.configure_script_logging(
        "generate_game", str(config_file))
    assert len(package_logger.handlers) == 1

    with caplog.at_level(logging.INFO, logger="backend.scripts"):
        logger.info("Placed %d points", 42)

    assert "Placed 42 points" in caplog.text


def test_shutdown_logging_flushes_closes_and_ignores_transport_errors(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: pathlib.Path,
) -> None:
    """Verify shutdown_logging flushes/closes handlers and swallows transport errors."""
    _enable_cloud_logging_env(monkeypatch)
    missing_config = tmp_path / "nonexistent.ini"

    mock_creds = unittest.mock.MagicMock(
        spec=google.auth.credentials.Credentials)
    mock_client = unittest.mock.MagicMock(spec=google.cloud.logging.Client)
    mock_handler = unittest.mock.MagicMock(
        spec=google.cloud.logging.handlers.CloudLoggingHandler)
    mock_handler.level = logging.INFO
    mock_handler.flush.side_effect = (
        google.api_core.exceptions.ServiceUnavailable("network down"))

    with unittest.mock.patch(
            "google.auth.default",
            return_value=(mock_creds, "geodashing-v2"),
            autospec=True,
    ), unittest.mock.patch(
            "google.cloud.logging.Client",
            return_value=mock_client,
            autospec=True,
    ), unittest.mock.patch(
            "google.cloud.logging.handlers.CloudLoggingHandler",
            return_value=mock_handler,
            autospec=True,
    ):
        backend.scripts.logging_utils.configure_script_logging(
            "reroll_dashpoint",
            str(missing_config),
        )

    package_logger = logging.getLogger(
        backend.scripts.logging_utils.PACKAGE_LOGGER_NAME)
    assert len(package_logger.handlers) == 2

    backend.scripts.logging_utils.shutdown_logging()

    mock_handler.flush.assert_called_once()
    mock_handler.close.assert_called_once()
    assert len(package_logger.handlers) == 0


def test_script_logging_context_manager_shuts_down_on_exit(
    tmp_path: pathlib.Path, ) -> None:
    """Verify script_logging detaches managed handlers when exiting context."""
    config_file = tmp_path / "config.ini"
    package_logger = logging.getLogger(
        backend.scripts.logging_utils.PACKAGE_LOGGER_NAME)

    with backend.scripts.logging_utils.script_logging(
            "context_test", str(config_file)) as logger:
        assert logger.name == "backend.scripts.context_test"
        assert len(package_logger.handlers) == 1

    assert len(package_logger.handlers) == 0


def test_missing_credentials_file_falls_back_to_console(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: pathlib.Path,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify missing explicit/configured credentials file logs warning and keeps console."""
    _enable_cloud_logging_env(monkeypatch)
    config_file = tmp_path / "config.ini"
    config_file.write_text(
        '[logging]\nCLOUD_LOGGING_PROJECT_ID = ""\n'
        '[gemini]\nGEMINI_PROJECT_ID = "gemini-proj"\n'
        '[mail]\nGOOGLE_APPLICATION_CREDENTIALS = "/does/not/exist.json"\n',
        encoding="utf-8",
    )

    with caplog.at_level(logging.WARNING, logger="backend.scripts"):
        logger = backend.scripts.logging_utils.configure_script_logging(
            "game_utils",
            str(config_file),
            credentials_path="   ",
        )

    assert "Cloud Logging disabled for 'game_utils'" in caplog.text
    assert logger.name == "backend.scripts.game_utils"
    package_logger = logging.getLogger(
        backend.scripts.logging_utils.PACKAGE_LOGGER_NAME)
    assert len(package_logger.handlers) == 1


def test_relative_credentials_path_resolves_against_repo_root(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: pathlib.Path,
) -> None:
    """Verify relative GOOGLE_APPLICATION_CREDENTIALS resolves from repo root when CWD differs."""
    _enable_cloud_logging_env(monkeypatch)
    monkeypatch.chdir(tmp_path)

    config_file = tmp_path / "config.ini"
    config_file.write_text(
        '[mail]\nGOOGLE_APPLICATION_CREDENTIALS = "backend/config.ini.example"\n',
        encoding="utf-8",
    )

    mock_creds = unittest.mock.MagicMock(
        spec=google.oauth2.service_account.Credentials)
    mock_creds.project_id = "geodashing-v2"
    mock_client = unittest.mock.MagicMock(spec=google.cloud.logging.Client)
    mock_handler = unittest.mock.MagicMock(
        spec=google.cloud.logging.handlers.CloudLoggingHandler)
    mock_handler.level = logging.INFO

    with unittest.mock.patch(
            "google.oauth2.service_account.Credentials.from_service_account_file",
            return_value=mock_creds,
            autospec=True,
    ) as mock_from_file, unittest.mock.patch(
            "google.cloud.logging.Client",
            return_value=mock_client,
            autospec=True,
    ), unittest.mock.patch(
            "google.cloud.logging.handlers.CloudLoggingHandler",
            return_value=mock_handler,
            autospec=True,
    ):
        backend.scripts.logging_utils.configure_script_logging(
            "game_utils",
            str(config_file),
        )

    called_path = mock_from_file.call_args.args[0]
    assert called_path.endswith("backend/config.ini.example")
    assert pathlib.Path(called_path).exists()


def test_bounded_background_transport_sets_grace_period(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: pathlib.Path,
) -> None:
    """Verify configured CloudLoggingHandler transport uses bounded grace_period."""
    _enable_cloud_logging_env(monkeypatch)
    missing_config = tmp_path / "nonexistent.ini"

    mock_creds = unittest.mock.MagicMock(
        spec=google.auth.credentials.Credentials)
    mock_client = unittest.mock.MagicMock(spec=google.cloud.logging.Client)
    mock_handler = unittest.mock.MagicMock(
        spec=google.cloud.logging.handlers.CloudLoggingHandler)
    mock_handler.level = logging.INFO

    with unittest.mock.patch(
            "google.auth.default",
            return_value=(mock_creds, "geodashing-v2"),
            autospec=True,
    ), unittest.mock.patch(
            "google.cloud.logging.Client",
            return_value=mock_client,
            autospec=True,
    ), unittest.mock.patch(
            "google.cloud.logging.handlers.CloudLoggingHandler",
            return_value=mock_handler,
            autospec=True,
    ) as mock_handler_cls:
        backend.scripts.logging_utils.configure_script_logging(
            "reroll_dashpoint",
            str(missing_config),
        )

    transport_cls = mock_handler_cls.call_args.kwargs["transport"]
    with unittest.mock.patch(
            "google.cloud.logging_v2.handlers.transports.BackgroundThreadTransport.__init__",
            return_value=None,
            autospec=True,
    ) as mock_super_init:
        transport_cls(mock_client, "geodashing-scripts")
        mock_super_init.assert_called_once_with(
            unittest.mock.ANY,
            mock_client,
            "geodashing-scripts",
            grace_period=backend.scripts.logging_utils.
            CLOUD_FLUSH_GRACE_PERIOD_S,
        )


def test_get_script_logger_returns_package_child() -> None:
    """Verify get_script_logger returns a logger under backend.scripts."""
    logger = backend.scripts.logging_utils.get_script_logger("game_utils")
    assert logger.name == "backend.scripts.game_utils"


def test_main_execution_routes_info_logs_to_package_handlers(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Verify running a script as __main__ emits INFO and ERROR logs via package handlers."""
    monkeypatch.setattr(sys, "argv",
                        ["game_utils.py", "--rollover", "--dry-run"])
    monkeypatch.delitem(sys.modules,
                        "backend.scripts.game_utils",
                        raising=False)

    @contextlib.contextmanager
    def _fake_db_session(
        _config_path: str,
    ) -> collections.abc.Iterator[tuple[unittest.mock.MagicMock,
                                        unittest.mock.MagicMock]]:
        mock_conn = unittest.mock.MagicMock()
        mock_cursor = unittest.mock.MagicMock()
        mock_cursor.fetchall.return_value = []
        yield mock_conn, mock_cursor

    with unittest.mock.patch(
            "backend.scripts.db_utils.db_session",
            side_effect=_fake_db_session,
            autospec=True,
    ):
        with pytest.raises(SystemExit) as exc_info:
            runpy.run_module("backend.scripts.game_utils", run_name="__main__")

    assert exc_info.value.code == 1
    captured_err = capsys.readouterr().err
    assert (
        "INFO [backend.scripts.game_utils] GEODASHING MONTHLY TURNOVER ORCHESTRATOR"
        in captured_err)
    assert "ERROR [backend.scripts.game_utils] Game utility failed:" in captured_err


def test_cli_scripts_use_explicit_script_logger() -> None:
    """Verify every CLI script binds its module logger via get_script_logger."""
    scripts_dir = (pathlib.Path(
        backend.scripts.logging_utils.__file__).resolve().parent)
    cli_scripts = (
        "game_utils.py",
        "generate_game.py",
        "generate_summary.py",
        "prepare_roads.py",
        "prepare_water.py",
        "reroll_dashpoint.py",
        "seed_major_cities.py",
    )
    for filename in cli_scripts:
        source = (scripts_dir / filename).read_text(encoding="utf-8")
        assert "logging.getLogger(__name__)" not in source
        assert "get_script_logger(" in source


def test_script_logging_logs_and_reraises_unhandled_exception(
    caplog: pytest.LogCaptureFixture,
    tmp_path: pathlib.Path,
) -> None:
    """Verify unhandled exceptions are logged at ERROR with traceback and re-raised."""
    config_file = tmp_path / "config.ini"
    package_logger = logging.getLogger(
        backend.scripts.logging_utils.PACKAGE_LOGGER_NAME)

    with caplog.at_level(logging.ERROR, logger="backend.scripts"):
        with pytest.raises(KeyError, match="missing_key"):
            with backend.scripts.logging_utils.script_logging(
                    "crash_test", str(config_file)):
                raise KeyError("missing_key")

    error_records = [
        rec for rec in caplog.records if rec.levelno == logging.ERROR
        and "Unhandled exception in script 'crash_test'" in rec.getMessage()
    ]
    assert len(error_records) == 1
    assert error_records[0].exc_info is not None
    assert "missing_key" in caplog.text
    assert len(package_logger.handlers) == 0


def test_script_logging_does_not_log_system_exit(
    caplog: pytest.LogCaptureFixture,
    tmp_path: pathlib.Path,
) -> None:
    """Verify SystemExit propagates without emitting an unhandled-exception log."""
    config_file = tmp_path / "config.ini"
    package_logger = logging.getLogger(
        backend.scripts.logging_utils.PACKAGE_LOGGER_NAME)

    with caplog.at_level(logging.ERROR, logger="backend.scripts"):
        with pytest.raises(SystemExit) as exc_info:
            with backend.scripts.logging_utils.script_logging(
                    "exit_test", str(config_file)):
                raise SystemExit(1)

    assert exc_info.value.code == 1
    assert "Unhandled exception" not in caplog.text
    assert len(package_logger.handlers) == 0
