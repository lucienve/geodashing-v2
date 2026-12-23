<?php

declare(strict_types=1);

use App\Database;
use App\Services\SeoMetaService;

require_once __DIR__ . '/../vendor/autoload.php';
require_once __DIR__ . '/../backend/Database.php';

$seoDb = null;
if (SeoMetaService::requiresDatabase($_GET)) {
    try {
        $seoDb = Database::getConnection();
    } catch (\Throwable $e) {
        error_log('SEO metadata database connection failed: ' . $e->getMessage());
    }
}

$seoMeta = (new SeoMetaService($seoDb))->resolve($_GET);
$isTesting = (getenv('APP_ENV') ?: ($_ENV['APP_ENV'] ?? '')) === 'testing';
$esc = static fn(string $value): string => htmlspecialchars(
    $value,
    ENT_QUOTES | ENT_SUBSTITUTE,
    'UTF-8'
);
?>
<!DOCTYPE html>
<html lang="en">

<head>
    <meta charset="UTF-8">

    <!-- Mobile viewport settings to prevent layout zooming when tapping inputs -->
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">

    <!-- SEO Pipeline Basics -->
    <title><?= $esc($seoMeta['title']) ?></title>
    <meta name="description" content="<?= $esc($seoMeta['description']) ?>">
    <link id="canonical-link" rel="canonical" href="<?= $esc($seoMeta['canonical']) ?>">

    <!-- Branding -->
    <link rel="icon" href="favicon.ico" type="image/x-icon">
    <link rel="icon" type="image/png" sizes="32x32" href="favicon-32x32.png">
    <link rel="icon" type="image/png" sizes="16x16" href="favicon-16x16.png">
    <link rel="apple-touch-icon" sizes="180x180" href="apple-touch-icon.png">
    <link rel="manifest" href="site.webmanifest">

    <!-- Google Fonts: Inter for readability, Roboto Mono for data displays -->
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link
        href="https://fonts.googleapis.com/css2?family=Roboto+Mono:wght@400;600;700&family=Inter:wght@400;600&display=swap"
        rel="stylesheet">

    <!-- Core Glassmorphism Design System -->
    <link rel="stylesheet" href="css/index.css">
</head>

<body>

    <!-- Layer 0: The persistent Google Map. 
         This map stays cached in memory
         as the player navigates through the site. -->
    <div id="map-wrapper">
        <div id="map"
            data-maps-mode="<?= $isTesting ? 'mock' : 'live' ?>"
            data-markerclusterer-src="https://unpkg.com/@googlemaps/markerclusterer@2.6.2/dist/index.min.js"<?php if (!$isTesting) : ?>
            data-maps-src="https://maps.googleapis.com/maps/api/js?key=AIzaSyBDJBkvgGtuwxwadQc4-T13K5Ifg_HcFDg&amp;callback=initMap&amp;loading=async&amp;libraries=marker"<?php endif; ?>></div>
    </div>

    <!-- Layer 1: The Glassmorphism UI Shell overlaying the Map completely -->
    <div id="ui-shell">

        <!-- Top Navigation -->
        <nav id="top-nav" class="glass-panel">
            <div class="nav-brand-group">
                <h1 class="logo glow-text">
                    <a href="#home">GEODASHING<span class="version-tag">.v2</span></a>
                </h1>
                <div id="game-switcher" class="game-switcher">
                    <button type="button" id="game-switcher-btn" class="game-switcher-btn" aria-haspopup="dialog"
                        aria-expanded="false" aria-controls="game-switcher-popover" aria-label="Select Game Context">
                        <span class="switcher-label-full">[ Loading ... ]</span>
                        <span class="switcher-label-compact">[ Loading ... ]</span>
                    </button>
                    <div id="game-switcher-popover" class="game-switcher-popover glass-panel d-none" role="dialog"
                        aria-label="Select Game"></div>
                </div>
            </div>

            <div id="desktop-links" class="nav-links">
                <!-- Standard navigation links are dynamically generated in app.js via the APP_NAVIGATION array -->
                <a href="#login" id="nav-auth-btn" class="nav-link highlight">Player login</a>
            </div>

            <!-- Mobile Hamburger Toggle -->
            <button id="mobile-menu-btn" class="btn btn-outline glow-box">☰</button>
        </nav>

        <!-- GPS Error Banner (Overlay Warning) -->
        <div id="gps-error-banner" class="d-none">
            <span class="error-icon">⚠️</span> GPS location not available. Some features may be limited.
        </div>

        <!-- Non-Active Game Context Floating Banner -->
        <div id="game-context-banner" class="game-context-banner glass-panel d-none" role="region" aria-label="Game Context Alert">
            <div class="banner-content">
                <span class="banner-icon" aria-hidden="true">ℹ️</span>
                <span id="game-context-banner-text" class="banner-text">Viewing Historical Game</span>
                <button type="button" id="btn-context-switch-active" class="btn btn-secondary btn-sm banner-action-btn">Switch to Active Game</button>
            </div>
        </div>

        <!-- Mobile Navigation Drawer -->
        <div id="mobile-nav-drawer" class="glass-panel">
            <button id="mobile-close-btn" class="btn btn-outline glow-box">&times;</button>
            <div class="mobile-nav-links">
                <!-- Standard navigation links are dynamically generated in app.js via the APP_NAVIGATION array -->
                <a href="#login" id="mobile-nav-auth-btn" class="nav-link highlight">Player login</a>
            </div>
        </div>

        <!-- Mobile Navigation Backdrop -->
        <div id="mobile-nav-backdrop"></div>

        <!-- Proximity Radar HUD (Initially hidden/d-none) -->
        <div id="radar-hud" class="d-none">
            <!-- Collapsible panel toggle button -->
            <button id="radar-hud-toggle" class="hud-toggle-btn" aria-label="Collapse panel">▲</button>
            <div class="hud-content-wrapper">
                <div class="hud-left">
                    <div class="radar-ping">
                        <span class="ping-core"></span>
                        <span class="ping-wave"></span>
                    </div>
                    <div class="hud-details">
                        <div class="hud-title">TARGET: <span id="radar-target-id">GD-XXX</span></div>
                        <div class="hud-sub" id="radar-distance-text">IN RANGE &mdash; 0m away</div>
                    </div>
                </div>
                <button class="hud-action-btn" id="radar-btn-log">LOG VISIT</button>
            </div>
        </div>

        <!-- Layer 2: The Router Content Injector.
             When the URL hash changes (e.g., `#report`), app.js dynamically fetches 
             the template and places the HTML into this container. -->
        <main id="app-content"></main>

    </div>

    <!-- Cookie Consent Banner -->
    <div id="cookie-consent-banner" class="d-none cookie-banner" data-nosnippet>
        <div class="cookie-text">
            We use minimal analytics to improve your Geodashing experience. Accept diagnostic cookies?
        </div>
        <div class="cookie-buttons">
            <button id="btn-accept-cookies" class="btn btn-outline btn-accept">ACCEPT</button>
            <button id="btn-deny-cookies" class="btn btn-outline btn-deny">DENY</button>
        </div>
    </div>

    <!-- Core Javascript (Load order matters here) -->
    <script src="js/analytics.js"></script>
    <script src="js/api.js"></script>
    <script src="js/visibility-manager.js"></script>
    <script src="js/draft-storage.js"></script>
    <script src="js/controllers.js"></script>
    <script src="js/app.js"></script>
    <script src="js/map.js"></script>
</body>

</html>