<?php

/**
 * Global Session and Security Bootstrapper
 */

declare(strict_types=1);

require_once __DIR__ . '/../vendor/autoload.php';

use App\Services\AuthService;

// Set default timezone to UTC for consistent date evaluations across environments
date_default_timezone_set('UTC');

// 1. Enforce strict session cookie parameters
ini_set('session.gc_maxlifetime', (string)(86400 * 30)); // 30 days garbage collection
session_set_cookie_params([
    'lifetime' => 86400 * 30, // 30 days
    'path' => '/',
    'secure' => isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] === 'on', // Require HTTPS if available
    'httponly' => true,
    'samesite' => 'Strict'
]);

// 2. HTTP Defense-in-Depth Headers
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: SAMEORIGIN');
header('Strict-Transport-Security: max-age=2592000');
header('Cross-Origin-Opener-Policy: same-origin-allow-popups');
header("Content-Security-Policy: frame-ancestors 'self';");
// Note: We omit full CSP because Google Maps dynamically injects complex inline styles
// and cross-domain iframes that break easily under strict rules.

// 3. Configure custom session storage (Bypass Ubuntu cron job)
if ((getenv('APP_ENV') ?: ($_ENV['APP_ENV'] ?? '')) !== 'testing') {
    $customSessionPath = '/var/lib/geodashing_sessions';
    if (is_dir($customSessionPath) && is_writable($customSessionPath)) {
        session_save_path($customSessionPath);
        ini_set('session.gc_probability', '1');
        ini_set('session.gc_divisor', '100');
    }
}

// 4. Boot session
session_start();

// Refresh rolling cookies and CSRF state only for authenticated sessions so
// unauthenticated background probes cannot overwrite a newly regenerated session.
if (!empty($_SESSION['user_id'])) {
    $now = time();
    $lastRefresh = (int) ($_SESSION['last_cookie_refresh'] ?? 0);
    if ($lastRefresh === 0 || ($now - $lastRefresh) >= 3600) {
        setcookie(session_name(), session_id(), [
            'expires' => $now + 86400 * 30,
            'path' => '/',
            'secure' => isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] === 'on',
            'httponly' => true,
            'samesite' => 'Strict'
        ]);
        $_SESSION['last_cookie_refresh'] = $now;
    }

    // Force a session write to update the server-side session file's modification time
    // This prevents read-only sessions from being garbage collected after 30 days
    $_SESSION['last_activity'] = $now;

    if (empty($_SESSION['csrf_token']) || ($_COOKIE['csrf_token'] ?? '') !== $_SESSION['csrf_token']) {
        AuthService::syncCsrfCookie();
    }
}

// 6. POST Request size limit validation
$contentLength = isset($_SERVER['CONTENT_LENGTH']) ? (int)$_SERVER['CONTENT_LENGTH'] : 0;
$postMaxSizeBytes = (static function (): int {
    $val = trim((string) ini_get('post_max_size'));
    if ($val === '') {
        return 0;
    }
    $last = strtolower($val[strlen($val) - 1]);
    $bytes = (int) $val;
    return match ($last) {
        'g' => $bytes * 1024 * 1024 * 1024,
        'm' => $bytes * 1024 * 1024,
        'k' => $bytes * 1024,
        default => $bytes,
    };
})();
$maxBytes = $postMaxSizeBytes;

$exceeded = false;
if ($_SERVER['REQUEST_METHOD'] === 'POST' && $contentLength > 0 && $maxBytes > 0) {
    $exceeded = ($contentLength > $maxBytes);
}

if ($exceeded) {
    header('Content-Type: application/json');
    http_response_code(413);
    echo json_encode([
        "status" => "error",
        "message" => "Upload rejected: Total request size exceeds the server's post_max_size limit ("
            . ini_get('post_max_size')
            . "). Please select fewer photos or reduce their resolution."
    ]);
    exit;
}

// 7. CSRF Token Validation
// We enforce CSRF checks across all state-mutating requests (POST, PUT, DELETE, PATCH)
// if the user currently holds an active, authenticated Session Context.
// Initial unauthenticated POST operations (like login, signup) establish state seamlessly.
$requestMethod = $_SERVER['REQUEST_METHOD'] ?? '';
if (in_array($requestMethod, ['POST', 'PUT', 'DELETE', 'PATCH'], true) && !empty($_SESSION['user_id'])) {
    $providedToken = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';

    if (empty($providedToken) || !hash_equals($_SESSION['csrf_token'], $providedToken)) {
        header('Content-Type: application/json');
        http_response_code(403);
        echo json_encode([
            "status" => "error",
            "message" => "Security Validation Failed. Invalid or missing CSRF token."
        ]);
        exit;
    }
}
