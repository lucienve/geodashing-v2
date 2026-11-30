<?php

declare(strict_types=1);

namespace App\Services;

use DOMDocument;
use InvalidArgumentException;

/**
 * ExportService
 *
 * Exposes a structured DOMDocument renderer formatting bounding box subsets
 * into GPS-compatible schema wrappers (.gpx, .loc, .kml).
 */
class ExportService
{
    /**
     * XML namespace for Geodashing private tag extensions in GPX exports.
     */
    public const string GD_GPX_NAMESPACE = 'https://www.geodashing.org/gpx/1';

    /**
     * White teardrop paddle icon URL so KML <IconStyle><color> tints cleanly.
     */
    public const string KML_ICON_HREF = 'https://maps.google.com/mapfiles/kml/paddle/wht-blank.png';

    /**
     * Generates an XML string in the specified format for the given dashpoints.
     *
     * @param array<int, array<string, mixed>> $points The array of dashpoints to format.
     * @param string $format The export format ('gpx', 'loc', or 'kml').
     * @param array<string, array{color?: mixed, shape?: mixed}> $userTags Optional map of
     *        dashpoint_id => private tag details.
     * @return string The generated XML string.
     * @throws InvalidArgumentException If the format is not supported.
     */
    public function generateXml(array $points, string $format, array $userTags = []): string
    {
        // Bootstrap the XML layout builder
        $dom = new DOMDocument('1.0', 'UTF-8');
        $dom->formatOutput = true; // Maps clean indentation

        if ($format === 'gpx') {
            $resolvedTags = [];
            $hasTaggedPoints = false;
            foreach ($points as $pt) {
                $pointId = (string) $pt['id'];
                $resolved = $this->resolveTag($pointId, $userTags);
                $resolvedTags[$pointId] = $resolved;
                if ($resolved !== null) {
                    $hasTaggedPoints = true;
                }
            }

            $gpx = $dom->createElement('gpx');
            $gpx->setAttribute('version', '1.1');
            $gpx->setAttribute('creator', 'Geodashing V2 API Engine');
            $gpx->setAttribute('xmlns', 'http://www.topografix.com/GPX/1/1');
            if ($hasTaggedPoints) {
                $gpx->setAttributeNS(
                    'http://www.w3.org/2000/xmlns/',
                    'xmlns:gd',
                    self::GD_GPX_NAMESPACE
                );
            }
            $dom->appendChild($gpx);

            foreach ($points as $pt) {
                // Create waypoint element and attach to <gpx> before NS child creation
                // so libxml2 reuses the root xmlns:gd declaration without duplicating it.
                $wpt = $dom->createElement('wpt');
                $wpt->setAttribute('lat', (string)$pt['lat']);
                $wpt->setAttribute('lon', (string)$pt['lon']);
                $gpx->appendChild($wpt);

                $pointId = (string) $pt['id'];
                $idSafe = htmlspecialchars($pointId);
                $tag = $resolvedTags[$pointId] ?? null;

                $name = $dom->createElement('name', $idSafe);
                $wpt->appendChild($name);

                $desc = $dom->createElement('desc', 'Dashpoint ' . $idSafe);
                $wpt->appendChild($desc);

                $link = $dom->createElement('link');
                $link->setAttribute('href', 'https://www.geodashing.org/#dashpoint?id=' . $idSafe);
                $linkText = $dom->createElement('text', 'View on Geodashing');
                $link->appendChild($linkText);
                $wpt->appendChild($link);

                $sym = $dom->createElement('sym');
                $sym->appendChild($dom->createTextNode($tag !== null ? $tag['name'] : 'Waypoint'));
                $wpt->appendChild($sym);

                $type = $dom->createElement('type', 'Dashpoint');
                $wpt->appendChild($type);

                if ($tag !== null) {
                    $extensions = $dom->createElement('extensions');
                    $wpt->appendChild($extensions);
                    $gdTag = $dom->createElementNS(self::GD_GPX_NAMESPACE, 'gd:tag');
                    $gdTag->setAttribute('color', $tag['color']);
                    $gdTag->setAttribute('shape', $tag['shape']);
                    $gdTag->appendChild($dom->createTextNode($tag['name']));
                    $extensions->appendChild($gdTag);
                }
            }
        } elseif ($format === 'loc') {
            // Geocaching legacy LOC formats
            $loc = $dom->createElement('loc');
            $loc->setAttribute('version', '1.0');
            $loc->setAttribute('src', 'Geodashing V2 System');
            $dom->appendChild($loc);

            foreach ($points as $pt) {
                $waypoint = $dom->createElement('waypoint');
                $idSafe = htmlspecialchars($pt['id']);

                $name = $dom->createElement('name', $idSafe);
                $name->setAttribute('id', $idSafe);
                $waypoint->appendChild($name);

                $coord = $dom->createElement('coord');
                $coord->setAttribute('lat', (string)$pt['lat']);
                $coord->setAttribute('lon', (string)$pt['lon']);
                $waypoint->appendChild($coord);

                $type = $dom->createElement('type', 'Dashpoint');
                $waypoint->appendChild($type);

                $link = $dom->createElement('link', 'https://www.geodashing.org/#dashpoint?id=' . $idSafe);
                $link->setAttribute('text', 'View on Geodashing');
                $waypoint->appendChild($link);

                $loc->appendChild($waypoint);
            }
        } elseif ($format === 'kml') {
            // Keyhole Markup Language (KML) 2.2 standard format
            $resolvedTags = [];
            // Style IDs use tag-{shape}, relying on shapes being unique per preset in TagService::ALLOWED_TAGS.
            $usedStyles = [];
            foreach ($points as $pt) {
                $pointId = (string) $pt['id'];
                $resolved = $this->resolveTag($pointId, $userTags);
                $resolvedTags[$pointId] = $resolved;
                if ($resolved !== null && !isset($usedStyles[$resolved['shape']])) {
                    $usedStyles[$resolved['shape']] = $resolved;
                }
            }

            $kml = $dom->createElement('kml');
            $kml->setAttribute('xmlns', 'http://www.opengis.net/kml/2.2');
            $dom->appendChild($kml);

            $document = $dom->createElement('Document');
            $kml->appendChild($document);

            $docName = $dom->createElement('name', 'Geodashing V2 Dashpoints');
            $document->appendChild($docName);

            $docDesc = $dom->createElement('description', 'Exported Dashpoints from Geodashing V2');
            $document->appendChild($docDesc);

            foreach ($usedStyles as $shape => $preset) {
                $style = $dom->createElement('Style');
                $style->setAttribute('id', 'tag-' . $shape);

                $iconStyle = $dom->createElement('IconStyle');
                $colorEl = $dom->createElement('color');
                $colorEl->appendChild($dom->createTextNode($this->hexToKmlColor($preset['color'])));
                $iconStyle->appendChild($colorEl);

                $iconEl = $dom->createElement('Icon');
                $hrefEl = $dom->createElement('href');
                $hrefEl->appendChild($dom->createTextNode(self::KML_ICON_HREF));
                $iconEl->appendChild($hrefEl);
                $iconStyle->appendChild($iconEl);

                $style->appendChild($iconStyle);
                $document->appendChild($style);
            }

            foreach ($points as $pt) {
                $placemark = $dom->createElement('Placemark');
                $pointId = (string) $pt['id'];
                $idSafe = htmlspecialchars($pointId);
                $tag = $resolvedTags[$pointId] ?? null;

                $name = $dom->createElement('name', $idSafe);
                $placemark->appendChild($name);

                // Build CDATA description
                $descContent = "Dashpoint: {$idSafe}<br>";
                if ($tag !== null) {
                    $tagLabelSafe = htmlspecialchars($tag['name'], ENT_QUOTES | ENT_HTML5, 'UTF-8');
                    $descContent .= "Tag: {$tagLabelSafe}<br>";
                }
                $descContent .= "<a href=\"https://www.geodashing.org/#dashpoint?id={$idSafe}\">View on Geodashing</a>";
                $cdata = $dom->createCDATASection($descContent);
                $desc = $dom->createElement('description');
                $desc->appendChild($cdata);
                $placemark->appendChild($desc);

                if ($tag !== null) {
                    $styleUrl = $dom->createElement('styleUrl');
                    $styleUrl->appendChild($dom->createTextNode('#tag-' . $tag['shape']));
                    $placemark->appendChild($styleUrl);

                    $extendedData = $dom->createElement('ExtendedData');
                    $tagFields = [
                        'tag' => $tag['name'],
                        'tag_color' => $tag['color'],
                        'tag_shape' => $tag['shape'],
                    ];
                    foreach ($tagFields as $fieldName => $fieldValue) {
                        $dataEl = $dom->createElement('Data');
                        $dataEl->setAttribute('name', $fieldName);
                        $valueEl = $dom->createElement('value');
                        $valueEl->appendChild($dom->createTextNode($fieldValue));
                        $dataEl->appendChild($valueEl);
                        $extendedData->appendChild($dataEl);
                    }
                    $placemark->appendChild($extendedData);
                }

                $point = $dom->createElement('Point');

                // Set altitudeMode to clampToGround to ensure pins clamp to terrain surface
                $altMode = $dom->createElement('altitudeMode', 'clampToGround');
                $point->appendChild($altMode);

                // KML coordinates format: longitude,latitude,altitude (no spaces)
                $coordsText = (string)$pt['lon'] . ',' . (string)$pt['lat'] . ',0';
                $coordinates = $dom->createElement('coordinates', $coordsText);
                $point->appendChild($coordinates);

                $placemark->appendChild($point);
                $document->appendChild($placemark);
            }
        } else {
            throw new InvalidArgumentException("Error: Unsupported document format structure securely rejected.");
        }

        return $dom->saveXML() ?: '';
    }

    /**
     * Resolves and normalizes a valid private tag for a dashpoint ID.
     *
     * @param string $dashpointId The dashpoint identifier.
     * @param array<string, array{color?: mixed, shape?: mixed}> $userTags User tag map.
     * @return array{name: string, color: string, shape: string}|null Resolved tag or null.
     */
    private function resolveTag(string $dashpointId, array $userTags): ?array
    {
        if (!isset($userTags[$dashpointId]) || !is_array($userTags[$dashpointId])) {
            return null;
        }

        $raw = $userTags[$dashpointId];
        $rawColor = $raw['color'] ?? null;
        $rawShape = $raw['shape'] ?? null;

        if (!is_string($rawColor) || !is_string($rawShape)) {
            return null;
        }

        $color = strtolower(trim($rawColor));
        $shape = strtolower(trim($rawShape));
        $label = TagService::getTagLabel($color, $shape);

        if ($label === null) {
            return null;
        }

        return [
            'name' => $label,
            'color' => $color,
            'shape' => $shape,
        ];
    }

    /**
     * Converts a 6-digit #RRGGBB hex color into KML's lowercase aabbggrr format.
     *
     * @param string $hexColor Hex color string (e.g., #8e24aa).
     * @return string KML ABGR color string (e.g., ffaa248e).
     */
    private function hexToKmlColor(string $hexColor): string
    {
        $hex = ltrim(strtolower(trim($hexColor)), '#');
        if (strlen($hex) !== 6) {
            return 'ffffffff';
        }

        return 'ff' . substr($hex, 4, 2) . substr($hex, 2, 2) . substr($hex, 0, 2);
    }
}
