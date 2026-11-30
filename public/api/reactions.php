<?php

/**
 * Visit Reactions API Endpoint
 *
 * Allows authenticated, verified players to add or remove positive reactions
 * on another player's approved dashpoint visit log.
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

    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if (!in_array($method, ['POST', 'DELETE'], true)) {
        http_response_code(405);
        echo json_encode([
            'status' => 'error',
            'message' => 'Method not allowed. POST or DELETE required.',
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

    $visitId = is_array($input)
        ? filter_var($input['visit_id'] ?? null, FILTER_VALIDATE_INT)
        : false;
    $reactionType = is_array($input) ? ($input['reaction_type'] ?? null) : null;

    if ($visitId === false || $visitId <= 0 || !is_string($reactionType)) {
        http_response_code(400);
        echo json_encode([
            'status' => 'error',
            'message' => 'Valid visit_id and reaction_type are required.',
        ]);
        exit;
    }

    try {
        $db = \App\Database::getConnection();
        $reactionService = new ReactionService($db);
        $userId = (int) $_SESSION['user_id'];

        $result = $method === 'POST'
            ? $reactionService->addReaction($userId, $visitId, trim($reactionType))
            : $reactionService->removeReaction($userId, $visitId, trim($reactionType));

        if (($result['status'] ?? '') !== 'success') {
            $code = (int) ($result['code'] ?? 400);
            unset($result['code']);
            http_response_code($code);
        }

        echo json_encode($result);
    } catch (Throwable $e) {
        error_log('Reactions API Error: ' . $e->getMessage());
        http_response_code(500);
        echo json_encode([
            'status' => 'error',
            'message' => 'An internal server error occurred while processing your reaction.',
        ]);
    }
}
