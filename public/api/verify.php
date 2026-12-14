<?php

/**
 * Email Verification Endpoint
 *
 * Intercepts the GET verification token link sent via email.
 */

declare(strict_types=1);

use App\Services\AuthService;
use App\Services\GoogleGroupService;

require_once __DIR__ . '/../../backend/session.php';
require_once __DIR__ . '/../../vendor/autoload.php';
require_once __DIR__ . '/../../backend/Database.php';

$token = $_GET['token'] ?? '';

if (empty($token)) {
    // Redirect to home when token is missing
    header("Location: ../#home");
    exit;
}

try {
    $db = \App\Database::getConnection();
    $authService = new AuthService($db);

    $result = $authService->verifyEmail($token);

    if ($result['status'] === 'success') {
        // Mark the user as logged in.
        session_regenerate_id(true);
        $_SESSION['user_id'] = $result['user_id'];
        $_SESSION['username'] = $result['username'];
        $_SESSION['is_verified'] = 1;
        $_SESSION['last_cookie_refresh'] = time();
        AuthService::syncCsrfCookie(true);

        // Auto-enroll user in the player mailing list if preference was requested
        if (!empty($result['subscribe_group']) && !empty($result['email'])) {
            try {
                $groupService = new GoogleGroupService();
                $groupService->addMember($result['email']);
            } catch (Throwable $e) {
                error_log("Verification mailing list auto-subscription error: " . $e->getMessage());
            }
        }

        // Redirect with success anchor
        $subscribeParam = !empty($result['subscribe_group']) ? '&subscribe=1' : '';
        header("Location: ../#login?verified=true" . $subscribeParam);
        exit;
    } else {
        // Token invalid or already consumed
        header("Location: ../#login?error=invalid_token");
        exit;
    }
} catch (Exception $e) {
    error_log("Verification Endpoint Failure: " . $e->getMessage());
    header("Location: ../#home");
    exit;
}
