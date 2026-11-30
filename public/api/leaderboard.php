<?php

/**
 * Leaderboards API Endpoint
 *
 * Computes and returns JSON player rankings for a game, ordered by total
 * score (with shared standard competition ranks on ties) and username.
 */

declare(strict_types=1);

use App\Services\LeaderboardService;

header('Content-Type: application/json');

if (basename(__FILE__) === basename($_SERVER['PHP_SELF'] ?? '')) {
    require_once __DIR__ . '/../../vendor/autoload.php';
    require_once __DIR__ . '/../../backend/Database.php';

    try {
        $db = \App\Database::getConnection();

        // 1. Identify the logical Game Loop constraints
        $gameId = filter_var($_GET['game_id'] ?? null, FILTER_VALIDATE_INT);

        if (!$gameId) {
            // Default to the currently "Active" game mapping dynamically
            $stmt = $db->query("SELECT id FROM games WHERE is_active = TRUE LIMIT 1");
            $game = $stmt->fetch(PDO::FETCH_ASSOC);
            if (!$game) {
                http_response_code(404);
                echo json_encode(["status" => "error", "message" => "No active game found."]);
                exit;
            }
            $gameId = (int)$game['id'];
        }

        // 2. Instantiate the Mathematical Aggregator Engine
        $leaderboardService = new LeaderboardService($db);

        // 3. Extract the clean arrays strictly isolating Solo logic bounds
        $ranks = $leaderboardService->getSoloRankings($gameId, 100);

        echo json_encode([
            "status" => "success",
            "game_id" => $gameId,
            "data" => $ranks
        ]);
    } catch (Exception $e) {
        error_log("Leaderboard API Error: " . $e->getMessage());
        http_response_code(500);
        echo json_encode(["status" => "error", "message" => "Database aggregation error."]);
    }
}
