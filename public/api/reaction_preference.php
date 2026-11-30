<?php

/**
 * Reaction Preference API Endpoint
 *
 * Allows authenticated, verified players to toggle whether other players
 * may add reactions to their dashpoint visit logs.
 *
 * @package Geodashing\API
 */

declare(strict_types=1);

use App\Services\ReactionService;

if (basename(__FILE__) === basename($_SERVER['PHP_SELF'] ?? '')) {
    require_once __DIR__ . '/../../vendor/autoload.php';
    require_once __DIR__ . '/../../backend/session.php';
    header('Content-Type: application/json');
    require_once __DIR__ . '/../../backend/Database.php';

    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST') {
        http_response_code(405);
        echo json_encode([
            'status' => 'error',
            'message' => 'Method not allowed. POST required.',
        ]);
        exit;
    }

    if (empty($_SESSION['user_id']) || empty($_SESSION['is_verified'])) {
        http_response_code(401);
        echo json_encode([
            'status' => 'error',
            'message' => 'Authentication required. You must be logged in with a verified account.',
        ]);
        exit;
    }

    $rawInput = file_get_contents('php://input');
    $input = is_string($rawInput) ? json_decode($rawInput, true) : null;

    if (
        !is_array($input)
        || !array_key_exists('allow_reactions', $input)
        || !is_bool($input['allow_reactions'])
    ) {
        http_response_code(400);
        echo json_encode([
            'status' => 'error',
            'message' => "Invalid request payload. The 'allow_reactions' boolean parameter is required.",
        ]);
        exit;
    }

    try {
        $db = \App\Database::getConnection();
        $reactionService = new ReactionService($db);
        $result = $reactionService->setReactionPreference(
            (int) $_SESSION['user_id'],
            $input['allow_reactions']
        );
        echo json_encode($result);
    } catch (Throwable $e) {
        error_log('Reaction Preference API Error: ' . $e->getMessage());
        http_response_code(500);
        echo json_encode([
            'status' => 'error',
            'message' => 'An internal server error occurred while updating your reaction preference.',
        ]);
    }
}
