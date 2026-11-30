<?php

declare(strict_types=1);

namespace App\Tests;

use App\Services\MailerTrait;
use PHPUnit\Framework\Attributes\CoversTrait;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

/**
 * MailerTraitTest
 *
 * Verifies the MailerTrait email construction and testing-mode bypass.
 */
#[CoversTrait(MailerTrait::class)]
class MailerTraitTest extends TestCase
{
    /**
     * Sets up the test fixtures.
     */
    #[\Override]
    protected function setUp(): void
    {
        // Force the testing environment variable just in case
        putenv('APP_ENV=testing');
        $_ENV['APP_ENV'] = 'testing';
    }

    /**
     * Verifies that executeMail returns true without calling Google APIs when APP_ENV=testing.
     */
    #[Test]
    public function testExecuteMailBypassesApiInTestingEnv(): void
    {
        // Anonymous class to expose the trait
        $mailer = new class {
            use MailerTrait {
                executeMail as public publicExecuteMail;
            }
        };

        // This will trigger the APP_ENV=testing early return
        // No Google_Client will be instantiated and no exceptions will be thrown.
        $result = $mailer->publicExecuteMail("test@example.com", "Subject", "<h1>HTML</h1>", "Text");

        $this->assertTrue($result, "Expected executeMail to return true immediately when APP_ENV=testing");
    }

    /**
     * Verifies that sendVisitReportEmail constructs expected HTML content and subject.
     */
    #[Test]
    public function testSendVisitReportConstructsProperHtml(): void
    {
        // Anonymous class to intercept executeMail
        $mailer = new class {
            use MailerTrait;

            public ?string $lastTo = null;
            public ?string $lastSubject = null;
            public ?string $lastHtmlMessage = null;
            public ?string $lastTextMessage = null;

            protected function executeMail(
                string $to,
                string $subject,
                string $htmlMessage,
                ?string $textMessage = null
            ): bool {
                $this->lastTo = $to;
                $this->lastSubject = $subject;
                $this->lastHtmlMessage = $htmlMessage;
                $this->lastTextMessage = $textMessage;
                return true;
            }

            public function publicSendVisitReportEmail(
                string $username,
                string $dashpointId,
                int $distance,
                int $points,
                int $totalPointsAllGames,
                int $totalPointsGame,
                bool $isAttempt,
                ?string $notes,
                ?string $photosJson,
                int $previousHuntsAllGames = 0,
                int $previousHuntsGame = 0,
                ?string $geoContext = null,
                bool $isEdit = false,
                bool $allowReactions = true
            ): void {
                $this->sendVisitReportEmail(
                    $username,
                    $dashpointId,
                    $distance,
                    $points,
                    $totalPointsAllGames,
                    $totalPointsGame,
                    $isAttempt,
                    $notes,
                    $photosJson,
                    $previousHuntsAllGames,
                    $previousHuntsGame,
                    $geoContext,
                    $isEdit,
                    $allowReactions
                );
            }
        };

        // Inject testing mailing list address via environment
        putenv('MAILING_LIST_ADDRESS=dashers@geodashing.org');
        $_ENV['MAILING_LIST_ADDRESS'] = 'dashers@geodashing.org';

        $mailer->publicSendVisitReportEmail(
            "Lucien",
            "DP123",
            5000,
            10,
            100,
            20,
            false,
            "Found it.",
            (string)json_encode([
                ["url" => "http://example.com/photo.jpg", "thumb_url" => "http://example.com/photo_thumb.jpg"]
            ]),
            123,
            2,
            "Forest"
        );

        $this->assertEquals("dashers@geodashing.org", $mailer->lastTo);
        $this->assertEquals("New Dashpoint Log: Lucien claimed DP123", $mailer->lastSubject);
        $this->assertNotNull($mailer->lastHtmlMessage);

        // Validate HTML content
        $this->assertStringContainsString("<h2>New Dashpoint Log</h2>", $mailer->lastHtmlMessage);
        $this->assertStringContainsString("Lucien", $mailer->lastHtmlMessage);
        $this->assertStringContainsString("DP123", $mailer->lastHtmlMessage);
        $this->assertStringContainsString("5000 meters", $mailer->lastHtmlMessage);
        $this->assertStringContainsString("Found it.", $mailer->lastHtmlMessage);
        $this->assertStringContainsString(
            "<a href='http://example.com/photo.jpg' target='_blank'><img src='http://example.com/photo_thumb.jpg'",
            $mailer->lastHtmlMessage
        );
        $this->assertStringContainsString("Total lifetime hunts by Lucien:</strong> 123", $mailer->lastHtmlMessage);
        $this->assertStringContainsString(
            "Previous hunts in this game by Lucien:</strong> 2",
            $mailer->lastHtmlMessage
        );
        $this->assertStringContainsString("Points in this game:</strong> 20", $mailer->lastHtmlMessage);
        $this->assertStringContainsString("Lifetime points:</strong> 100", $mailer->lastHtmlMessage);
        $this->assertStringContainsString("React to this log on Geodashing.org →", $mailer->lastHtmlMessage);

        // Test the zero-hunt conditionals and opted-out reaction footer suppression
        $mailer->publicSendVisitReportEmail(
            "Lucien",
            "DP124",
            10,
            5,
            5,
            5,
            false,
            null,
            null,
            0,
            0,
            null,
            false,
            false
        );
        $this->assertStringContainsString(
            "First dashpoint found by user - welcome to geodashing!",
            $mailer->lastHtmlMessage
        );
        $this->assertStringContainsString("First dashpoint this game!", $mailer->lastHtmlMessage);
        $this->assertStringNotContainsString("React to this log on Geodashing.org", $mailer->lastHtmlMessage);
    }
}
