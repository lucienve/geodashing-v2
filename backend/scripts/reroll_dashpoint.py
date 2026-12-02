"""Module for relocating a geodashing point within a given radius on dry land."""

import argparse
import json
import logging
import math
import os
import sys

import geopandas as gpd
import numpy as np
import shapely
import shapely.geometry

import backend.scripts.generate_game
import backend.scripts.logging_utils
import backend.scripts.prepare_water
import backend.scripts.road_proximity

LOGGER = backend.scripts.logging_utils.get_script_logger("reroll_dashpoint")

# Mean radius of the Earth in kilometers
EARTH_RADIUS_KM: float = 6371.0

# Kilometers per degree of latitude: (2 * pi * R) / 360 degrees (~111.19 km/deg)
KM_PER_DEGREE_LAT: float = (2.0 * math.pi * EARTH_RADIUS_KM) / 360.0

# Minimum cos(latitude) floor to prevent ZeroDivisionError at Earth's poles (+/-90 deg)
MIN_COS_LAT_FLOOR: float = 0.01

# Minimum relocation distance in kilometers (100 meters) to ensure a distinct new coordinate
MIN_REROLL_RADIUS_KM: float = 0.1


def haversine_distance_km(lat1: float, lon1: float, lat2: float,
                          lon2: float) -> float:
    """Calculates Great Circle distance between two coordinates in km.

    Args:
        lat1: First point latitude in degrees.
        lon1: First point longitude in degrees.
        lat2: Second point latitude in degrees.
        lon2: Second point longitude in degrees.

    Returns:
        Distance in kilometers.
    """
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    delta_phi = math.radians(lat2 - lat1)
    delta_lambda = math.radians(lon2 - lon1)

    a = (math.sin(delta_phi / 2.0)**2 +
         math.cos(phi1) * math.cos(phi2) * math.sin(delta_lambda / 2.0)**2)
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))
    return EARTH_RADIUS_KM * c


def is_valid_land_point(
    lat: float, lon: float,
    spatial_filter: backend.scripts.road_proximity.SpatialFilterProtocol
) -> bool:
    """Checks if a `(lat, lon)` point lies on dry land or within a 100m coastal buffer.

    Projects to EPSG:6933, applies a 100m buffer, and excludes inland lakes.
    """
    point = shapely.geometry.Point(lon, lat)
    gdf = gpd.GeoDataFrame(geometry=[point], crs="EPSG:4326")
    proj_points = gdf.to_crs(epsg=6933)

    proj_buffers = shapely.buffer(proj_points.geometry, 100)
    land_map, lake_map = spatial_filter.get_candidate_matches(
        list(proj_buffers))

    if 0 in land_map:
        buffer_geom = proj_buffers[0]
        matching_lands = land_map[0]
        matching_lakes = lake_map.get(0, [])
        return spatial_filter.eval_boundary_point(buffer_geom, matching_lands,
                                                  matching_lakes)

    return False


def generate_polar_candidate(
        origin: tuple[float, float],
        min_radius_km: float = MIN_REROLL_RADIUS_KM,
        max_radius_km: float = 10.0) -> tuple[float, float]:
    """Generates a random coordinate uniformly distributed in the target annulus.

    Args:
        origin (tuple[float, float]): Origin coordinate (latitude, longitude).
        min_radius_km (float): Minimum relocation distance in kilometers.
        max_radius_km (float): Maximum relocation distance in kilometers.

    Returns:
        tuple[float, float]: Candidate coordinate (latitude, longitude).
    """
    origin_lat_deg, origin_lon_deg = origin
    origin_lat_rad = math.radians(origin_lat_deg)
    origin_lon_rad = math.radians(origin_lon_deg)

    # Uniform areal sampling in circular annulus: r = sqrt(u * (r_max^2 - r_min^2) + r_min^2)
    rand_fraction = np.random.uniform(0.0, 1.0)
    sample_distance_km = math.sqrt(rand_fraction *
                                   (max_radius_km**2 - min_radius_km**2) +
                                   min_radius_km**2)

    angular_distance_rad = sample_distance_km / EARTH_RADIUS_KM
    bearing_rad = np.random.uniform(0.0, 2.0 * math.pi)

    # Great-circle direct destination formula
    cand_lat_rad = math.asin(
        math.sin(origin_lat_rad) * math.cos(angular_distance_rad) +
        math.cos(origin_lat_rad) * math.sin(angular_distance_rad) *
        math.cos(bearing_rad))
    cand_lon_rad = origin_lon_rad + math.atan2(
        math.sin(bearing_rad) * math.sin(angular_distance_rad) *
        math.cos(origin_lat_rad),
        math.cos(angular_distance_rad) -
        math.sin(origin_lat_rad) * math.sin(cand_lat_rad))

    cand_lat_deg = math.degrees(cand_lat_rad)
    cand_lon_deg = (math.degrees(cand_lon_rad) + 540.0) % 360.0 - 180.0
    return cand_lat_deg, cand_lon_deg


def compute_search_bbox(
        origin: tuple[float, float],
        max_radius_km: float) -> tuple[float, float, float, float]:
    """Computes a padded (minx, miny, maxx, maxy) bounding box in degrees around origin."""
    lat, lon = origin
    pad_km = max_radius_km + 1.0
    dlat = pad_km / KM_PER_DEGREE_LAT
    min_lat = max(-90.0, lat - dlat)
    max_lat = min(90.0, lat + dlat)

    if (lat + dlat) >= 90.0 or (lat - dlat) <= -90.0:
        return -180.0, min_lat, 180.0, max_lat

    lat_extent = max(abs(min_lat), abs(max_lat))
    cos_lat = max(math.cos(math.radians(lat_extent)), MIN_COS_LAT_FLOOR)
    dlon = pad_km / (KM_PER_DEGREE_LAT * cos_lat)

    if dlon >= 180.0 or (lon - dlon) < -180.0 or (lon + dlon) > 180.0:
        return -180.0, min_lat, 180.0, max_lat

    return lon - dlon, min_lat, lon + dlon, max_lat


def find_valid_reroll_point(
        origin: tuple[float, float],
        max_radius_km: float = 10.0,
        spatial_filter: backend.scripts.road_proximity.SpatialFilterProtocol
    | None = None,
        max_attempts: int = 2000,
        verbose: bool = False) -> tuple[float, float]:
    """Finds a valid land point within `max_radius_km` (>= 100m from origin).

    Raises:
        RuntimeError: If no valid point is found within `max_attempts`.
    """
    if spatial_filter is None:
        bbox = compute_search_bbox(origin, max_radius_km)
        current_dir = os.path.dirname(os.path.abspath(__file__))
        config_path = os.path.join(current_dir, '../config.ini')
        water_path = backend.scripts.prepare_water.resolve_water_gpkg(
            config_path=config_path)
        spatial_filter = backend.scripts.generate_game.build_spatial_filter(
            water_path, verbose=verbose, bbox=bbox)

    for _ in range(max_attempts):
        lat_f, lon_f = generate_polar_candidate(origin, MIN_REROLL_RADIUS_KM,
                                                max_radius_km)
        if is_valid_land_point(lat_f, lon_f, spatial_filter):
            return lat_f, lon_f

    msg = (
        f"Could not find a valid land point within {max_radius_km} km of {origin} "
        f"after {max_attempts} attempts.")
    raise RuntimeError(msg)


def main() -> None:
    """CLI entrypoint for rerolling a dashpoint location."""
    parser = argparse.ArgumentParser(
        description="Reroll a dashpoint location on dry land.")
    parser.add_argument("--lat",
                        type=float,
                        required=True,
                        help="Origin latitude")
    parser.add_argument("--lon",
                        type=float,
                        required=True,
                        help="Origin longitude")
    parser.add_argument("--max-radius-km",
                        type=float,
                        default=10.0,
                        help="Maximum relocation radius in km (default: 10.0)")
    parser.add_argument(
        "--water-gpkg",
        type=str,
        default=None,
        help=
        "Optional water GeoPackage path (default: config.ini or data/world_osm_water.gpkg)"
    )
    parser.add_argument("--verbose",
                        action="store_true",
                        help="Emit INFO progress messages to stderr")
    parser.add_argument("--output-file",
                        type=str,
                        default=None,
                        help="Optional file path to write output JSON to")

    args = parser.parse_args()

    current_dir = os.path.dirname(os.path.abspath(__file__))
    config_path = os.path.join(current_dir, '../config.ini')
    with backend.scripts.logging_utils.script_logging(
            "reroll_dashpoint",
            config_path,
            console_level=logging.INFO if args.verbose else logging.CRITICAL +
            1,
            cloud_level=logging.INFO,
    ):
        try:
            LOGGER.info("Rerolling dashpoint near (%s, %s) within %.2f km",
                        args.lat, args.lon, args.max_radius_km)
            bbox = compute_search_bbox((args.lat, args.lon),
                                       args.max_radius_km)
            water_path = backend.scripts.prepare_water.resolve_water_gpkg(
                args.water_gpkg, config_path=config_path)
            spatial_filter = backend.scripts.generate_game.build_spatial_filter(
                water_path, verbose=args.verbose, bbox=bbox)

            new_lat, new_lon = find_valid_reroll_point((args.lat, args.lon),
                                                       args.max_radius_km,
                                                       spatial_filter,
                                                       verbose=args.verbose)

            output = {"status": "success", "lat": new_lat, "lon": new_lon}
            if args.output_file:
                with open(args.output_file, "w", encoding="utf-8") as f:
                    json.dump(output, f)
            LOGGER.info("Reroll succeeded: (%s, %s)", new_lat, new_lon)
            print(json.dumps(output))
        except (RuntimeError, ValueError, OSError) as e:
            LOGGER.error("Dashpoint reroll failed: %s", e)
            output = {"status": "error", "message": str(e)}
            if args.output_file:
                try:
                    with open(args.output_file, "w", encoding="utf-8") as f:
                        json.dump(output, f)
                except OSError:
                    pass
            print(json.dumps(output), file=sys.stderr)
            sys.exit(1)


if __name__ == "__main__":
    main()
