<?php

declare(strict_types=1);

namespace App\Services;

use PDO;

/**
 * Class ReactionService
 *
 * Manages positive peer-to-peer reactions on dashpoint visit logs and
 * player-level reaction opt-out preferences.
 */
class ReactionService
{
    /**
     * Allowed positive reaction identifiers in deterministic display order.
     */
    public const array ALLOWED_TYPES = ['like', 'photo', 'story', 'trek', 'funny'];

    /**
     * @var PDO The configured database connection.
     */
    private PDO $db;

    /**
     * Constructor.
     *
     * @param PDO|null $db The PDO database connection.
     */
    public function __construct(?PDO $db = null)
    {
        $this->db = $db ?: \App\Database::getConnection();
    }

    /**
     * Fetches grouped reactions for a batch of visit IDs.
     *
     * @param array<int|string> $visitIds List of visit IDs to query.
     * @return array<int, list<array{type: string, count: int, users: list<string>}>> Reactions keyed by visit ID.
     */
    public function getReactionsForVisits(array $visitIds): array
    {
        $normalizedIds = array_values(array_unique(array_filter(
            array_map('intval', $visitIds),
            static fn (int $id): bool => $id > 0
        )));

        if ($normalizedIds === []) {
            return [];
        }

        $placeholders = implode(', ', array_fill(0, count($normalizedIds), '?'));
        $stmt = $this->db->prepare("
            SELECT vr.visit_id, vr.reaction_type, u.username
            FROM visit_reactions vr
            JOIN users u ON vr.user_id = u.id
            WHERE vr.visit_id IN ({$placeholders})
            ORDER BY vr.created_at ASC, u.username ASC
        ");
        $stmt->execute($normalizedIds);
        $rows = $stmt->fetchAll(PDO::FETCH_ASSOC);

        $grouped = [];
        foreach ($rows as $row) {
            $visitId = (int) $row['visit_id'];
            $type = (string) $row['reaction_type'];
            $username = (string) $row['username'];
            if (!in_array($type, self::ALLOWED_TYPES, true)) {
                continue;
            }
            $grouped[$visitId][$type][] = $username;
        }

        $result = [];
        foreach ($grouped as $visitId => $typesMap) {
            $ordered = [];
            foreach (self::ALLOWED_TYPES as $allowedType) {
                if (!empty($typesMap[$allowedType])) {
                    $users = $typesMap[$allowedType];
                    $ordered[] = [
                        'type' => $allowedType,
                        'count' => count($users),
                        'users' => $users,
                    ];
                }
            }
            if ($ordered !== []) {
                $result[$visitId] = $ordered;
            }
        }

        return $result;
    }

    /**
     * Adds a positive reaction from an authenticated peer onto an approved visit log.
     *
     * @param int    $userId       The reacting user's ID.
     * @param int    $visitId      The target visit ID.
     * @param string $reactionType One of ReactionService::ALLOWED_TYPES.
     * @return array<string, mixed> Result payload including status and updated reactions.
     */
    public function addReaction(int $userId, int $visitId, string $reactionType): array
    {
        if (!in_array($reactionType, self::ALLOWED_TYPES, true)) {
            return [
                'status' => 'error',
                'code' => 400,
                'message' => 'Invalid reaction type.',
            ];
        }

        $visit = $this->fetchApprovedVisitAuthorState($visitId);
        if ($visit === null) {
            return [
                'status' => 'error',
                'code' => 404,
                'message' => 'Visit not found.',
            ];
        }

        if ((int) $visit['user_id'] === $userId) {
            return [
                'status' => 'error',
                'code' => 403,
                'message' => 'You cannot react to your own log.',
            ];
        }

        if (!(bool) ($visit['allow_reactions'] ?? true)) {
            return [
                'status' => 'error',
                'code' => 403,
                'message' => 'This player has disabled reactions on their logs.',
            ];
        }

        $insertStmt = $this->db->prepare("
            INSERT IGNORE INTO visit_reactions (visit_id, user_id, reaction_type)
            VALUES (:visit_id, :user_id, :type)
        ");
        $insertStmt->execute([
            ':visit_id' => $visitId,
            ':user_id' => $userId,
            ':type' => $reactionType,
        ]);

        $reactions = $this->getReactionsForVisits([$visitId])[$visitId] ?? [];

        return [
            'status' => 'success',
            'visit_id' => $visitId,
            'reactions' => $reactions,
        ];
    }

    /**
     * Removes a player's reaction from an approved visit log.
     *
     * @param int    $userId       The reacting user's ID.
     * @param int    $visitId      The target visit ID.
     * @param string $reactionType One of ReactionService::ALLOWED_TYPES.
     * @return array<string, mixed> Result payload including status and updated reactions.
     */
    public function removeReaction(int $userId, int $visitId, string $reactionType): array
    {
        if (!in_array($reactionType, self::ALLOWED_TYPES, true)) {
            return [
                'status' => 'error',
                'code' => 400,
                'message' => 'Invalid reaction type.',
            ];
        }

        $visit = $this->fetchApprovedVisitAuthorState($visitId);
        if ($visit === null) {
            return [
                'status' => 'error',
                'code' => 404,
                'message' => 'Visit not found.',
            ];
        }

        $deleteStmt = $this->db->prepare("
            DELETE FROM visit_reactions
            WHERE visit_id = :visit_id AND user_id = :user_id AND reaction_type = :type
        ");
        $deleteStmt->execute([
            ':visit_id' => $visitId,
            ':user_id' => $userId,
            ':type' => $reactionType,
        ]);

        $allowReactions = (bool) ($visit['allow_reactions'] ?? true);
        $reactions = $allowReactions
            ? ($this->getReactionsForVisits([$visitId])[$visitId] ?? [])
            : [];

        return [
            'status' => 'success',
            'visit_id' => $visitId,
            'reactions' => $reactions,
        ];
    }

    /**
     * Updates whether other players can react to the authenticated player's logs.
     *
     * @param int  $userId         The user ID updating their preference.
     * @param bool $allowReactions True to enable reactions, false to hide them.
     * @return array<string, mixed> Result payload with updated preference state.
     */
    public function setReactionPreference(int $userId, bool $allowReactions): array
    {
        $stmt = $this->db->prepare("UPDATE users SET allow_reactions = :allow WHERE id = :id");
        $stmt->execute([
            ':allow' => $allowReactions ? 1 : 0,
            ':id' => $userId,
        ]);

        return [
            'status' => 'success',
            'allow_reactions' => $allowReactions,
            'message' => $allowReactions
                ? 'Log reactions enabled for your dashpoint logs.'
                : 'Log reactions disabled for your dashpoint logs.',
        ];
    }

    /**
     * Loads the visit author and reaction opt-out flag for an approved visit.
     *
     * @param int $visitId The target visit ID.
     * @return array<string, mixed>|null Visit row or null if missing/unapproved.
     */
    private function fetchApprovedVisitAuthorState(int $visitId): ?array
    {
        if ($visitId <= 0) {
            return null;
        }

        $stmt = $this->db->prepare("
            SELECT v.id, v.user_id, v.status, u.allow_reactions
            FROM visits v
            JOIN users u ON v.user_id = u.id
            WHERE v.id = :visit_id
            LIMIT 1
        ");
        $stmt->execute([':visit_id' => $visitId]);
        $visit = $stmt->fetch(PDO::FETCH_ASSOC);

        if (!$visit || ($visit['status'] ?? '') !== 'approved') {
            return null;
        }

        return $visit;
    }
}
