"""Unit tests for the backend reroll_dashpoint spatial module."""

import json
import math
import pathlib
import typing

import geopandas as gpd
import pytest
import shapely.geometry

import backend.scripts.generate_game
import backend.scripts.prepare_water
import backend.scripts.reroll_dashpoint


def test_haversine_distance_km() -> None:
    """Verifies Great Circle distance calculations using known landmarks."""
    # Distance between London (51.5074, -0.1278) and Paris (48.8566, 2.3522) is approx 343 km
    dist = backend.scripts.reroll_dashpoint.haversine_distance_km(
        51.5074, -0.1278, 48.8566, 2.3522)
    assert 330.0 < dist < 360.0

    # Same point distance should be 0.0
    zero_dist = backend.scripts.reroll_dashpoint.haversine_distance_km(
        40.7128, -74.0060, 40.7128, -74.0060)
    assert math.isclose(zero_dist, 0.0, abs_tol=1e-5)


def test_is_valid_land_point(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verifies single coordinate evaluation against land spatial filter."""
    land_polygon = shapely.geometry.box(-2.0, 50.0, 2.0, 53.0)
    lake_polygon = shapely.geometry.box(0.5, 51.0, 1.0, 52.0)

    def read_file_side_effect(_path: str,
                              layer: str = "",
                              **_kwargs: typing.Any) -> gpd.GeoDataFrame:
        if layer == "land":
            return gpd.GeoDataFrame(geometry=[land_polygon], crs="EPSG:4326")
        if layer == "water":
            return gpd.GeoDataFrame(geometry=[lake_polygon], crs="EPSG:4326")
        return gpd.GeoDataFrame()

    monkeypatch.setattr("backend.scripts.prepare_water.gpd.read_file",
                        read_file_side_effect)

    spatial_filter = backend.scripts.generate_game.build_spatial_filter(
        "mock_water.gpkg", verbose=False)
    # London (51.5074, -0.1278) is dry land
    is_valid = backend.scripts.reroll_dashpoint.is_valid_land_point(
        51.5074, -0.1278, spatial_filter)
    assert is_valid is True


def test_find_valid_reroll_point(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verifies valid reroll point selection on dry land using mock GeoPackage."""
    land_polygon = shapely.geometry.box(-2.0, 50.0, 2.0, 53.0)
    lake_polygon = shapely.geometry.box(0.5, 51.0, 1.0, 52.0)

    def read_file_side_effect(_path: str,
                              layer: str = "",
                              **_kwargs: typing.Any) -> gpd.GeoDataFrame:
        if layer == "land":
            return gpd.GeoDataFrame(geometry=[land_polygon], crs="EPSG:4326")
        if layer == "water":
            return gpd.GeoDataFrame(geometry=[lake_polygon], crs="EPSG:4326")
        return gpd.GeoDataFrame()

    monkeypatch.setattr("backend.scripts.prepare_water.gpd.read_file",
                        read_file_side_effect)

    # London origin (51.5074, -0.1278)
    origin = (51.5074, -0.1278)
    max_radius_km = 10.0

    spatial_filter = backend.scripts.generate_game.build_spatial_filter(
        "mock_water.gpkg", verbose=False)
    new_lat, new_lon = backend.scripts.reroll_dashpoint.find_valid_reroll_point(
        origin, max_radius_km, spatial_filter)
    # Verify distance constraint
    dist = backend.scripts.reroll_dashpoint.haversine_distance_km(
        origin[0], origin[1], new_lat, new_lon)
    assert 0.1 <= dist <= max_radius_km


def test_main_with_output_file(monkeypatch: pytest.MonkeyPatch,
                               tmp_path: pathlib.Path) -> None:
    """Verifies CLI main function writes output to specified --output-file."""
    output_file = tmp_path / "reroll_out.json"

    def mock_resolve_water_gpkg(*_args: typing.Any,
                                **_kwargs: typing.Any) -> str:
        return "resolved_water.gpkg"

    def mock_build_spatial_filter(*_args: typing.Any,
                                  **_kwargs: typing.Any) -> typing.Any:
        return None

    def mock_find_valid_reroll_point(
            *_args: typing.Any, **_kwargs: typing.Any) -> tuple[float, float]:
        return 51.51, -0.12

    monkeypatch.setattr("backend.scripts.prepare_water.resolve_water_gpkg",
                        mock_resolve_water_gpkg)
    monkeypatch.setattr("backend.scripts.generate_game.build_spatial_filter",
                        mock_build_spatial_filter)
    monkeypatch.setattr(
        "backend.scripts.reroll_dashpoint.find_valid_reroll_point",
        mock_find_valid_reroll_point)

    test_args = [
        "reroll_dashpoint.py",
        "--lat",
        "51.5074",
        "--lon",
        "-0.1278",
        "--output-file",
        str(output_file),
    ]
    monkeypatch.setattr("sys.argv", test_args)

    backend.scripts.reroll_dashpoint.main()

    assert output_file.exists()
    data = json.loads(output_file.read_text(encoding="utf-8"))
    assert data["status"] == "success"
    assert data["lat"] == 51.51
    assert data["lon"] == -0.12


def test_compute_search_bbox() -> None:
    """Verifies bounding box calculation around equator, poles, and antimeridian."""
    # Equator origin
    minx, miny, maxx, maxy = backend.scripts.reroll_dashpoint.compute_search_bbox(
        (0.0, 0.0), max_radius_km=10.0)
    assert minx < 0.0 < maxx
    assert miny < 0.0 < maxy
    assert miny >= -90.0 and maxy <= 90.0

    # Near North Pole (89.5 deg N) spans [-180, 180]
    p_minx, _, p_maxx, p_maxy = (
        backend.scripts.reroll_dashpoint.compute_search_bbox(
            (89.5, 10.0), max_radius_km=100.0))
    assert p_minx == -180.0
    assert p_maxx == 180.0
    assert p_maxy == 90.0

    # Near antimeridian (179.9 deg E) spans [-180, 180]
    a_minx, _, a_maxx, _ = backend.scripts.reroll_dashpoint.compute_search_bbox(
        (0.0, 179.9), max_radius_km=20.0)
    assert a_minx == -180.0
    assert a_maxx == 180.0


def test_main_cli_with_water_gpkg(tmp_path: pathlib.Path,
                                  monkeypatch: pytest.MonkeyPatch) -> None:
    """Verifies that --water-gpkg routes correctly in main()."""
    output_file = tmp_path / "result.json"
    fake_gpkg = tmp_path / "water.gpkg"
    fake_gpkg.write_bytes(b"data")

    called_gpkg: list[str] = []

    def mock_resolve_water_gpkg(custom_path: str | None = None,
                                **_kwargs: typing.Any) -> str:
        return custom_path or "default.gpkg"

    def mock_build_spatial_filter(water_gpkg: str,
                                  _verbose: bool = True,
                                  **_kwargs: typing.Any) -> typing.Any:
        called_gpkg.append(water_gpkg)
        return object()

    def mock_find_valid_reroll_point(
            *_args: typing.Any, **_kwargs: typing.Any) -> tuple[float, float]:
        return 40.0, -74.0

    monkeypatch.setattr(
        "backend.scripts.prepare_water.resolve_water_gpkg",
        mock_resolve_water_gpkg,
    )
    monkeypatch.setattr(
        "backend.scripts.generate_game.build_spatial_filter",
        mock_build_spatial_filter,
    )
    monkeypatch.setattr(
        "backend.scripts.reroll_dashpoint.find_valid_reroll_point",
        mock_find_valid_reroll_point,
    )

    test_args = [
        "reroll_dashpoint.py",
        "--lat",
        "40.0",
        "--lon",
        "-74.0",
        "--water-gpkg",
        str(fake_gpkg),
        "--output-file",
        str(output_file),
    ]
    monkeypatch.setattr("sys.argv", test_args)

    backend.scripts.reroll_dashpoint.main()

    assert output_file.exists()
    assert called_gpkg == [str(fake_gpkg)]


def test_main_cli_water_gpkg_missing_or_stale(
        tmp_path: pathlib.Path, monkeypatch: pytest.MonkeyPatch,
        capsys: pytest.CaptureFixture[str]) -> None:
    """Verifies CLI error output and exit code 1 when water GeoPackage is missing or stale."""
    output_file = tmp_path / "error_out.json"

    def mock_resolve_water_gpkg(*_args: typing.Any,
                                **_kwargs: typing.Any) -> str:
        raise RuntimeError(
            "Water GeoPackage is older than 6 months (180 days). Please refresh it."
        )

    monkeypatch.setattr(
        "backend.scripts.prepare_water.resolve_water_gpkg",
        mock_resolve_water_gpkg,
    )

    test_args = [
        "reroll_dashpoint.py",
        "--lat",
        "40.0",
        "--lon",
        "-74.0",
        "--output-file",
        str(output_file),
    ]
    monkeypatch.setattr("sys.argv", test_args)

    with pytest.raises(SystemExit) as exc_info:
        backend.scripts.reroll_dashpoint.main()

    assert exc_info.value.code == 1
    assert output_file.exists()
    data = json.loads(output_file.read_text(encoding="utf-8"))
    assert data["status"] == "error"
    assert "older than 6 months" in data["message"]
    err_data = json.loads(capsys.readouterr().err.strip())
    assert err_data == data


def test_main_cli_verbose_keeps_stdout_pure_json(
    tmp_path: pathlib.Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Verifies --verbose writes logs to stderr without polluting stdout JSON."""
    fake_gpkg = tmp_path / "water.gpkg"
    fake_gpkg.write_bytes(b"data")

    monkeypatch.setattr(
        "backend.scripts.prepare_water.resolve_water_gpkg",
        lambda *_args, **_kwargs: str(fake_gpkg),
    )
    monkeypatch.setattr(
        "backend.scripts.generate_game.build_spatial_filter",
        lambda *_args, **_kwargs: object(),
    )
    monkeypatch.setattr(
        "backend.scripts.reroll_dashpoint.find_valid_reroll_point",
        lambda *_args, **_kwargs: (40.1234, -74.5678),
    )
    monkeypatch.setattr(
        "sys.argv",
        [
            "reroll_dashpoint.py",
            "--lat",
            "40.0",
            "--lon",
            "-74.0",
            "--verbose",
        ],
    )

    backend.scripts.reroll_dashpoint.main()

    captured = capsys.readouterr()
    parsed = json.loads(captured.out.strip())
    assert parsed == {"status": "success", "lat": 40.1234, "lon": -74.5678}
    assert "Rerolling dashpoint" in captured.err
