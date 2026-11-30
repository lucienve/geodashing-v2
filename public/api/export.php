<?php

/**
 * XML Waypoints Export Utility
 *
 * Exposes a structured DOMDocument renderer formatting bounding box subsets
 * into GPS- and GIS-compatible schema wrappers (.gpx, .loc, .kml), embedding
 * the authenticated user's private tags in GPX and KML downloads. Pushes HTTP
 * headers simulating file downloads on web browsers.
 */

declare(strict_types=1);

use App\Services\SearchService;
use App\Services\ExportService;
use App\Services\TagService;

// If HTTP executes directly
if (basename(__FILE__) === basename($_SERVER['PHP_SELF'] ?? '')) {
    require_once __DIR__ . '/../../vendor/autoload.php';
    require_once __DIR__ . '/../../backend/session.php';
    require_once __DIR__ . '/../../backend/Database.php';

    header('Cache-Control: private, no-store');
    header('Vary: Cookie');

    // Require an active authenticated session
    if (!isset($_SESSION['user_id'])) {
        http_response_code(401);
        exit('Error: Unauthorized. You must be logged in to export dashpoint data.');
    }

    $userId = (int) $_SESSION['user_id'];
    session_write_close();

    // Parse the spatial layout
    $n = filter_var($_GET['n'] ?? '', FILTER_VALIDATE_FLOAT);
    $s = filter_var($_GET['s'] ?? '', FILTER_VALIDATE_FLOAT);
    $e = filter_var($_GET['e'] ?? '', FILTER_VALIDATE_FLOAT);
    $w = filter_var($_GET['w'] ?? '', FILTER_VALIDATE_FLOAT);

    // Parse the game_id constraint
    $gameId = filter_var($_GET['game_id'] ?? null, FILTER_VALIDATE_INT, FILTER_NULL_ON_FAILURE);

    // Default the export format to GPX and guard against non-string query arrays
    $rawFormat = $_GET['format'] ?? 'gpx';
    $format = is_string($rawFormat) ? $rawFormat : '';

    if ($n === false || $s === false || $e === false || $w === false) {
        http_response_code(400);
        exit('Error: Invalid spatial boundaries.');
    }

    if ($gameId === null || $gameId === false) {
        http_response_code(400);
        exit('Error: Missing or invalid game_id parameter.');
    }

    try {
        $db = \App\Database::getConnection();
        $searchService = new SearchService($db);
        $points = $searchService->searchRegion($n, $s, $e, $w, $gameId);

        $userTags = (!empty($points) && ($format === 'gpx' || $format === 'kml'))
            ? (new TagService($db))->getTagsForUserAndGame($userId, $gameId)
            : [];

        $exportService = new ExportService();
        $xmlOutput = $exportService->generateXml($points, $format, $userTags);

        $filenameSuffix = "_game_{$gameId}";

        if ($format === 'gpx') {
            // Set GPX attachment headers for browser download
            header('Content-Type: application/gpx+xml');
            header("Content-Disposition: attachment; filename=\"geodashing_v2{$filenameSuffix}_export.gpx\"");
        } elseif ($format === 'loc') {
            // Geocaching legacy LOC formats
            header('Content-Type: application/xml');
            header("Content-Disposition: attachment; filename=\"geodashing_v2{$filenameSuffix}_export.loc\"");
        } elseif ($format === 'kml') {
            // Keyhole Markup Language format for Google Earth
            header('Content-Type: application/vnd.google-earth.kml+xml');
            header("Content-Disposition: attachment; filename=\"geodashing_v2{$filenameSuffix}_export.kml\"");
        }

        // Output XML response body
        echo $xmlOutput;
    } catch (InvalidArgumentException $e) {
        http_response_code(400);
        exit($e->getMessage());
    } catch (Exception $e) {
        error_log("XML Export API Error: " . $e->getMessage());
        http_response_code(500);
        exit("Failed rendering XML layout globally.");
    }
}
