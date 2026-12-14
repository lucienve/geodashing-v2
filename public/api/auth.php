<?php

/**
 * Authentication API Endpoint
 *
 * Processes form-encoded POST requests and returns JSON for user signups,
 * logins, logouts, verification resends, password resets, and session checks.
 *
 * @package Geodashing\API
 */

declare(strict_types=1);

use App\Services\AuthService;

// Bypass procedural logic during PHPUnit inclusion
if (basename(__FILE__) === basename($_SERVER['PHP_SELF'] ?? '')) {
    require_once __DIR__ . '/../../vendor/autoload.php';
    require_once __DIR__ . '/../../backend/session.php';
    header('Content-Type: application/json');
    require_once __DIR__ . '/../../backend/Database.php';

    $action = $_GET['action'] ?? '';

    // Enforce POST
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        http_response_code(405);
        echo json_encode(["status" => "error", "message" => "Method not allowed"]);
        exit;
    }

    try {
        $db = \App\Database::getConnection();
        $authService = new AuthService($db);

        if ($action === 'signup') {
            $username = trim($_POST['username'] ?? '');
            $email = trim($_POST['email'] ?? '');
            $password = $_POST['password'] ?? '';
            $subscribe = isset($_POST['subscribe']) && $_POST['subscribe'] === '1';

            $result = $authService->signup($username, $email, $password, $subscribe);

            // Auto sign-in
            if ($result['status'] === 'success') {
                session_regenerate_id(true);
                $_SESSION['user_id'] = $result['user_id'];
                $_SESSION['username'] = $result['username'];
                $_SESSION['is_verified'] = $result['is_verified'];
                $_SESSION['last_cookie_refresh'] = time();
                AuthService::syncCsrfCookie(true);
                // Clean the raw database keys out of the JSON response payload
                unset($result['user_id'], $result['username'], $result['is_verified']);
            } else {
                http_response_code(400);
            }
            echo json_encode($result);
        } elseif ($action === 'login') {
            $username = trim($_POST['username'] ?? '');
            $password = $_POST['password'] ?? '';

            $result = $authService->login($username, $password);

            if ($result['status'] === 'success') {
                session_regenerate_id(true);
                $_SESSION['user_id'] = $result['user_id'];
                $_SESSION['username'] = $result['username'];
                $_SESSION['is_verified'] = $result['is_verified'];
                $_SESSION['last_cookie_refresh'] = time();
                AuthService::syncCsrfCookie(true);
                unset($result['user_id'], $result['username'], $result['is_verified']);
            } else {
                http_response_code(401);
            }
            echo json_encode($result);
        } elseif ($action === 'logout') {
            session_unset();
            session_destroy();
            echo json_encode(["status" => "success", "message" => "Logged out successfully"]);
        } elseif ($action === 'resend_verification') {
            // Require an active authenticated session
            if (!isset($_SESSION['user_id'])) {
                http_response_code(401);
                echo json_encode(["status" => "error", "message" => "Unauthorized access."]);
                exit;
            }

            // Skip sending if the account is already verified
            if (isset($_SESSION['is_verified']) && $_SESSION['is_verified']) {
                echo json_encode(["status" => "error", "message" => "Account is already verified."]);
                exit;
            }

            // Trigger verification email resend
            $result = $authService->resendVerification((int) $_SESSION['user_id']);
            if ($result['status'] !== 'success') {
                http_response_code(500);
            }
            echo json_encode($result);
        } elseif ($action === 'forgot_password') {
            $username = trim($_POST['username'] ?? '');
            if (empty($username)) {
                http_response_code(400);
                echo json_encode(["status" => "error", "message" => "Username is required"]);
                exit;
            }
            $result = $authService->forgotPassword($username);
            if ($result['status'] !== 'success') {
                http_response_code(400);
            }
            echo json_encode($result);
        } elseif ($action === 'reset_password') {
            $token = trim($_POST['token'] ?? '');
            $password = $_POST['password'] ?? '';
            if (empty($token) || empty($password)) {
                http_response_code(400);
                echo json_encode(["status" => "error", "message" => "Token and new password required"]);
                exit;
            }
            $result = $authService->resetPassword($token, $password);
            if ($result['status'] !== 'success') {
                http_response_code(400);
            }
            echo json_encode($result);
        } elseif ($action === 'session') {
            $configPath = __DIR__ . '/../../backend/config.ini';
            $config = (file_exists($configPath) && is_readable($configPath))
                ? (parse_ini_file($configPath, true) ?: [])
                : [];
            $rerollSection = $config['reroll'] ?? [];
            $rerollEnabled = filter_var($rerollSection['REROLL_ENABLED'] ?? true, FILTER_VALIDATE_BOOLEAN);
            $rerollMaxRadius = (float) ($rerollSection['REROLL_MAX_RADIUS_KM'] ?? 10.0);
            $rerollMaxPerPlayer = (int) ($rerollSection['REROLL_MAX_PER_PLAYER'] ?? 3);

            $rerollsUsed = 0;
            $gameId = isset($_GET['game_id']) ? (int) $_GET['game_id'] : null;

            // Return current session state to the SPA
            if (isset($_SESSION['user_id']) && isset($_SESSION['username'])) {
                if (empty($_SESSION['is_verified']) && $authService->isUserVerified((int) $_SESSION['user_id'])) {
                    $_SESSION['is_verified'] = 1;
                }

                if ($gameId !== null) {
                    $stmtRerolls = $db->prepare(
                        "SELECT COUNT(*) AS user_reroll_count "
                        . "FROM dashpoint_rerolls WHERE user_id = :user_id AND game_id = :game_id"
                    );
                    $stmtRerolls->execute(['user_id' => $_SESSION['user_id'], 'game_id' => $gameId]);
                    $rerollsUsed = (int) ($stmtRerolls->fetch()['user_reroll_count'] ?? 0);
                }

                echo json_encode([
                    "status" => "success",
                    "user_id" => $_SESSION['user_id'],
                    "username" => $_SESSION['username'],
                    "is_verified" => $_SESSION['is_verified'] ?? 0,
                    "post_max_size" => ini_get('post_max_size'),
                    "post_max_size_bytes" => $postMaxSizeBytes ?? 0,
                    "reroll_enabled" => $rerollEnabled,
                    "reroll_max_radius_km" => $rerollMaxRadius,
                    "reroll_max_per_player" => $rerollMaxPerPlayer,
                    "rerolls_used" => $rerollsUsed
                ]);
            } else {
                echo json_encode(["status" => "unauthenticated", "message" => "No active session"]);
            }
        } else {
            http_response_code(400);
            echo json_encode(["status" => "error", "message" => "Invalid action specified."]);
        }
    } catch (Exception $e) {
        error_log("Auth API Error: " . $e->getMessage());
        http_response_code(500);
        echo json_encode(["status" => "error", "message" => "Internal server error"]);
    }
}
