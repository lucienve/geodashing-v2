<?php

declare(strict_types=1);

namespace App\Tests;

use DOMDocument;
use DOMElement;
use PHPUnit\Framework\TestCase;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\Attributes\CoversClass;
use App\Services\ExportService;
use InvalidArgumentException;

/**
 * ExportServiceTest
 *
 * Verifies that the XML DOM rendering correctly formats GPX, LOC, and KML
 * string outputs (including private tags) based on input arrays, ensuring syntax remains well-formed.
 */
#[CoversClass(ExportService::class)]
class ExportServiceTest extends TestCase
{
    /**
     * @var ExportService
     */
    private ExportService $exportService;

    /**
     * Sets up the test fixtures.
     */
    #[\Override]
    protected function setUp(): void
    {
        $this->exportService = new ExportService();
    }

    /**
     * Verifies that the service correctly generates a GPX XML structure
     * for a valid array of dashpoints.
     */
    #[Test]
    public function processesGpxFormatCorrectlyWithDashpoints(): void
    {
        $points = [
            ['id' => 'GD001-AAAA', 'lat' => 45.0, 'lon' => -70.0],
            ['id' => 'GD001-BBBB', 'lat' => 46.0, 'lon' => -71.0],
        ];

        $xml = $this->exportService->generateXml($points, 'gpx');

        $this->assertStringContainsString('<?xml version="1.0" encoding="UTF-8"?>', $xml);
        $this->assertStringContainsString('<gpx', $xml);
        $this->assertStringContainsString('version="1.1"', $xml);
        $this->assertStringContainsString('creator="Geodashing V2 API Engine"', $xml);
        $this->assertStringContainsString('xmlns="http://www.topografix.com/GPX/1/1"', $xml);

        // Assert first point
        $this->assertStringContainsString('<wpt lat="45" lon="-70">', $xml);
        $this->assertStringContainsString('<name>GD001-AAAA</name>', $xml);
        $this->assertStringContainsString('<desc>Dashpoint GD001-AAAA</desc>', $xml);
        $this->assertStringContainsString('<sym>Waypoint</sym>', $xml);
        $this->assertStringContainsString('<type>Dashpoint</type>', $xml);
        $this->assertStringContainsString('<link href="https://www.geodashing.org/#dashpoint?id=GD001-AAAA">', $xml);
        $this->assertStringContainsString('<text>View on Geodashing</text>', $xml);

        // Assert second point
        $this->assertStringContainsString('<wpt lat="46" lon="-71">', $xml);
        $this->assertStringContainsString('<name>GD001-BBBB</name>', $xml);
        $this->assertStringContainsString('<desc>Dashpoint GD001-BBBB</desc>', $xml);
        $this->assertStringContainsString('<sym>Waypoint</sym>', $xml);
        $this->assertStringContainsString('<type>Dashpoint</type>', $xml);
        $this->assertStringContainsString('<link href="https://www.geodashing.org/#dashpoint?id=GD001-BBBB">', $xml);
        $this->assertStringContainsString('<text>View on Geodashing</text>', $xml);

        $this->assertStringContainsString('</gpx>', $xml);
    }

    /**
     * Verifies that the service correctly generates an empty GPX XML structure
     * when no dashpoints are provided.
     */
    #[Test]
    public function processesGpxFormatCorrectlyWithNoDashpoints(): void
    {
        $points = [];

        $xml = $this->exportService->generateXml($points, 'gpx');

        $this->assertStringContainsString('<?xml version="1.0" encoding="UTF-8"?>', $xml);
        $this->assertStringContainsString('<gpx', $xml);
        $this->assertStringContainsString('version="1.1"', $xml);
        $this->assertStringContainsString('creator="Geodashing V2 API Engine"', $xml);
        $this->assertStringContainsString('xmlns="http://www.topografix.com/GPX/1/1"', $xml);
        $this->assertStringContainsString('/>', $xml);
        $this->assertStringNotContainsString('<wpt', $xml);
    }

    /**
     * Verifies that the service correctly generates a LOC XML structure
     * for a valid array of dashpoints.
     */
    #[Test]
    public function processesLocFormatCorrectlyWithDashpoints(): void
    {
        $points = [
            ['id' => 'GD001-AAAA', 'lat' => 45.0, 'lon' => -70.0]
        ];

        $xml = $this->exportService->generateXml($points, 'loc');

        $this->assertStringContainsString('<?xml version="1.0" encoding="UTF-8"?>', $xml);
        $this->assertStringContainsString('<loc version="1.0" src="Geodashing V2 System">', $xml);

        // Assert point
        $this->assertStringContainsString('<waypoint>', $xml);
        $this->assertStringContainsString('<name id="GD001-AAAA">GD001-AAAA</name>', $xml);
        $this->assertStringContainsString('<coord lat="45" lon="-70"/>', $xml);
        $this->assertStringContainsString('<type>Dashpoint</type>', $xml);
        $this->assertStringContainsString(
            '<link text="View on Geodashing">https://www.geodashing.org/#dashpoint?id=GD001-AAAA</link>',
            $xml
        );

        $this->assertStringContainsString('</loc>', $xml);
    }

    /**
     * Verifies that the service correctly generates an empty LOC XML structure
     * when no dashpoints are provided.
     */
    #[Test]
    public function processesLocFormatCorrectlyWithNoDashpoints(): void
    {
        $points = [];

        $xml = $this->exportService->generateXml($points, 'loc');

        $this->assertStringContainsString('<?xml version="1.0" encoding="UTF-8"?>', $xml);
        $this->assertStringContainsString('<loc version="1.0" src="Geodashing V2 System"/>', $xml);
        $this->assertStringNotContainsString('<waypoint>', $xml);
    }

    /**
     * Verifies that the service correctly generates a KML XML structure
     * for a valid array of dashpoints.
     */
    #[Test]
    public function processesKmlFormatCorrectlyWithDashpoints(): void
    {
        $points = [
            ['id' => 'GD001-AAAA', 'lat' => 45.0, 'lon' => -70.0],
            ['id' => 'GD001-BBBB', 'lat' => 46.0, 'lon' => -71.0],
        ];

        $xml = $this->exportService->generateXml($points, 'kml');

        $this->assertStringContainsString('<?xml version="1.0" encoding="UTF-8"?>', $xml);
        $this->assertStringContainsString('<kml xmlns="http://www.opengis.net/kml/2.2">', $xml);
        $this->assertStringContainsString('<Document>', $xml);

        // Assert first point
        $this->assertStringContainsString('<Placemark>', $xml);
        $this->assertStringContainsString('<name>GD001-AAAA</name>', $xml);
        $this->assertStringContainsString(
            '<description><![CDATA[Dashpoint: GD001-AAAA<br>'
            . '<a href="https://www.geodashing.org/#dashpoint?id=GD001-AAAA">View on Geodashing</a>]]></description>',
            $xml
        );
        $this->assertStringContainsString('<Point>', $xml);
        $this->assertStringContainsString('<altitudeMode>clampToGround</altitudeMode>', $xml);
        $this->assertStringContainsString('<coordinates>-70,45,0</coordinates>', $xml);

        // Assert second point
        $this->assertStringContainsString('<name>GD001-BBBB</name>', $xml);
        $this->assertStringContainsString(
            '<description><![CDATA[Dashpoint: GD001-BBBB<br>'
            . '<a href="https://www.geodashing.org/#dashpoint?id=GD001-BBBB">View on Geodashing</a>]]></description>',
            $xml
        );
        $this->assertStringContainsString('<coordinates>-71,46,0</coordinates>', $xml);

        $this->assertStringContainsString('</Document>', $xml);
        $this->assertStringContainsString('</kml>', $xml);
    }

    /**
     * Verifies that the service correctly generates an empty KML XML structure
     * when no dashpoints are provided.
     */
    #[Test]
    public function processesKmlFormatCorrectlyWithNoDashpoints(): void
    {
        $points = [];

        $xml = $this->exportService->generateXml($points, 'kml');

        $this->assertStringContainsString('<?xml version="1.0" encoding="UTF-8"?>', $xml);
        $this->assertStringContainsString('<kml xmlns="http://www.opengis.net/kml/2.2">', $xml);
        $this->assertStringContainsString('<Document>', $xml);
        $this->assertStringNotContainsString('<Placemark>', $xml);
    }

    /**
     * Verifies that injecting an invalid format securely throws an exception.
     */
    #[Test]
    public function blocksUnsupportedFormatStrictly(): void
    {
        $this->expectException(InvalidArgumentException::class);
        $this->expectExceptionMessage('Error: Unsupported document format structure securely rejected.');

        $this->exportService->generateXml([], 'geojson');
    }

    /**
     * Verifies that GPX exports embed private tags in <sym> and <extensions>
     * while declaring xmlns:gd only once and leaving untagged points untouched.
     */
    #[Test]
    public function processesGpxWithMixedTaggedAndUntaggedDashpoints(): void
    {
        $points = [
            ['id' => 'GD001-AAAA', 'lat' => 45.0, 'lon' => -70.0],
            ['id' => 'GD001-BBBB', 'lat' => 46.0, 'lon' => -71.0],
            ['id' => 'GD001-CCCC', 'lat' => 47.0, 'lon' => -72.0],
        ];
        $userTags = [
            'GD001-AAAA' => ['color' => '#1a73e8', 'shape' => 'star'],
            'GD001-BBBB' => ['color' => ' #8E24AA ', 'shape' => ' Diamond '],
        ];

        $xml = $this->exportService->generateXml($points, 'gpx', $userTags);

        $this->assertSame(1, substr_count($xml, 'xmlns:gd="https://www.geodashing.org/gpx/1"'));
        $this->assertStringContainsString('<sym>Blue Star</sym>', $xml);
        $this->assertStringContainsString('<sym>Purple Diamond</sym>', $xml);
        $this->assertStringContainsString('<sym>Waypoint</sym>', $xml);
        $this->assertStringContainsString(
            '<gd:tag color="#1a73e8" shape="star">Blue Star</gd:tag>',
            $xml
        );
        $this->assertStringContainsString(
            '<gd:tag color="#8e24aa" shape="diamond">Purple Diamond</gd:tag>',
            $xml
        );
        $this->assertStringContainsString('<desc>Dashpoint GD001-AAAA</desc>', $xml);
        $this->assertSame(3, substr_count($xml, '<type>Dashpoint</type>'));
        $this->assertSame(2, substr_count($xml, '<extensions>'));
    }

    /**
     * Verifies that out-of-bounds and unknown/malformed tags are omitted from GPX exports.
     */
    #[Test]
    public function ignoresOutOfBoundsAndMalformedTagsInGpx(): void
    {
        $points = [
            ['id' => 'GD001-AAAA', 'lat' => 45.0, 'lon' => -70.0],
            ['id' => 'GD001-BBBB', 'lat' => 46.0, 'lon' => -71.0],
        ];
        $userTags = [
            'GD001-AAAA' => ['color' => '#000000', 'shape' => 'star'],
            'GD001-BBBB' => ['color' => 123, 'shape' => null],
            'GD001-OUTSIDE' => ['color' => '#1a73e8', 'shape' => 'star'],
        ];

        $xml = $this->exportService->generateXml($points, 'gpx', $userTags);

        $this->assertStringNotContainsString('xmlns:gd=', $xml);
        $this->assertStringNotContainsString('<extensions>', $xml);
        $this->assertSame(2, substr_count($xml, '<sym>Waypoint</sym>'));
    }

    /**
     * Verifies KML tag styling, ABGR conversion, deduplication, ExtendedData,
     * description annotation, and strict KML 2.2 child element ordering.
     */
    #[Test]
    public function processesKmlWithAllPresetsDeduplicationAndSchemaOrdering(): void
    {
        $points = [
            ['id' => 'GD001-AAAA', 'lat' => 45.0, 'lon' => -70.0],
            ['id' => 'GD001-AAAB', 'lat' => 45.1, 'lon' => -70.1],
            ['id' => 'GD001-AAAC', 'lat' => 45.2, 'lon' => -70.2],
            ['id' => 'GD001-AAAD', 'lat' => 45.3, 'lon' => -70.3],
            ['id' => 'GD001-AAAE', 'lat' => 45.4, 'lon' => -70.4],
            ['id' => 'GD001-AAAF', 'lat' => 45.5, 'lon' => -70.5],
        ];
        $userTags = [
            'GD001-AAAA' => ['color' => '#1a73e8', 'shape' => 'star'],
            'GD001-AAAB' => ['color' => '#8e24aa', 'shape' => 'diamond'],
            'GD001-AAAC' => ['color' => '#e64a19', 'shape' => 'triangle'],
            'GD001-AAAD' => ['color' => '#d81b60', 'shape' => 'square'],
            'GD001-AAAE' => ['color' => '#1a73e8', 'shape' => 'star'],
        ];

        $xml = $this->exportService->generateXml($points, 'kml', $userTags);

        $this->assertSame(1, substr_count($xml, '<Style id="tag-star">'));
        $this->assertSame(1, substr_count($xml, '<Style id="tag-diamond">'));
        $this->assertSame(1, substr_count($xml, '<Style id="tag-triangle">'));
        $this->assertSame(1, substr_count($xml, '<Style id="tag-square">'));
        $this->assertStringContainsString('<color>ffe8731a</color>', $xml);
        $this->assertStringContainsString('<color>ffaa248e</color>', $xml);
        $this->assertStringContainsString('<color>ff194ae6</color>', $xml);
        $this->assertStringContainsString('<color>ff601bd8</color>', $xml);
        $this->assertSame(4, substr_count($xml, '<href>' . ExportService::KML_ICON_HREF . '</href>'));

        $this->assertSame(2, substr_count($xml, '<styleUrl>#tag-star</styleUrl>'));
        $this->assertSame(5, substr_count($xml, '<ExtendedData>'));
        $this->assertMatchesRegularExpression('/<Data name="tag">\s*<value>Blue Star<\/value>\s*<\/Data>/', $xml);
        $this->assertMatchesRegularExpression('/<Data name="tag_color">\s*<value>#1a73e8<\/value>\s*<\/Data>/', $xml);
        $this->assertMatchesRegularExpression('/<Data name="tag_shape">\s*<value>star<\/value>\s*<\/Data>/', $xml);
        $this->assertStringContainsString(
            '<description><![CDATA[Dashpoint: GD001-AAAA<br>Tag: Blue Star<br>'
            . '<a href="https://www.geodashing.org/#dashpoint?id=GD001-AAAA">View on Geodashing</a>]]></description>',
            $xml
        );
        $this->assertStringContainsString(
            '<description><![CDATA[Dashpoint: GD001-AAAF<br>'
            . '<a href="https://www.geodashing.org/#dashpoint?id=GD001-AAAF">View on Geodashing</a>]]></description>',
            $xml
        );

        // Verify exact ogckml22.xsd element sequence under <Document> and <Placemark>
        $dom = new DOMDocument();
        $this->assertTrue($dom->loadXML($xml));
        $docNode = $dom->getElementsByTagName('Document')->item(0);
        $this->assertInstanceOf(DOMElement::class, $docNode);

        $docChildNames = [];
        foreach ($docNode->childNodes as $child) {
            if ($child instanceof DOMElement) {
                $docChildNames[] = $child->nodeName;
            }
        }
        $this->assertSame(
            [
                'name',
                'description',
                'Style',
                'Style',
                'Style',
                'Style',
                'Placemark',
                'Placemark',
                'Placemark',
                'Placemark',
                'Placemark',
                'Placemark',
            ],
            $docChildNames
        );

        $placemarks = $dom->getElementsByTagName('Placemark');
        $firstPlacemark = $placemarks->item(0);
        $this->assertInstanceOf(DOMElement::class, $firstPlacemark);
        $taggedOrder = [];
        foreach ($firstPlacemark->childNodes as $child) {
            if ($child instanceof DOMElement) {
                $taggedOrder[] = $child->nodeName;
            }
        }
        $this->assertSame(['name', 'description', 'styleUrl', 'ExtendedData', 'Point'], $taggedOrder);

        $untaggedPlacemark = $placemarks->item(5);
        $this->assertInstanceOf(DOMElement::class, $untaggedPlacemark);
        $untaggedOrder = [];
        foreach ($untaggedPlacemark->childNodes as $child) {
            if ($child instanceof DOMElement) {
                $untaggedOrder[] = $child->nodeName;
            }
        }
        $this->assertSame(['name', 'description', 'Point'], $untaggedOrder);
    }

    /**
     * Verifies that out-of-bounds tags do not emit <Style> or <ExtendedData> in KML.
     */
    #[Test]
    public function ignoresOutOfBoundsTagsInKml(): void
    {
        $points = [
            ['id' => 'GD001-AAAA', 'lat' => 45.0, 'lon' => -70.0],
        ];
        $userTags = [
            'GD001-OUTSIDE' => ['color' => '#1a73e8', 'shape' => 'star'],
        ];

        $xml = $this->exportService->generateXml($points, 'kml', $userTags);

        $this->assertStringNotContainsString('<Style', $xml);
        $this->assertStringNotContainsString('<styleUrl>', $xml);
        $this->assertStringNotContainsString('<ExtendedData>', $xml);
        $this->assertStringNotContainsString('Tag:', $xml);
    }

    /**
     * Verifies that LOC exports remain completely unchanged even when user tags are supplied.
     */
    #[Test]
    public function leavesLocFormatUnchangedWhenUserTagsProvided(): void
    {
        $points = [
            ['id' => 'GD001-AAAA', 'lat' => 45.0, 'lon' => -70.0],
        ];
        $userTags = [
            'GD001-AAAA' => ['color' => '#1a73e8', 'shape' => 'star'],
        ];

        $withoutTags = $this->exportService->generateXml($points, 'loc');
        $withTags = $this->exportService->generateXml($points, 'loc', $userTags);

        $this->assertSame($withoutTags, $withTags);
        $this->assertStringNotContainsString('Blue Star', $withTags);
    }
}
