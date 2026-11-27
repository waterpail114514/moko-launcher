"""Trace the approved raster, fit smooth vector fills, and keep its original layout.

This is an asset-authoring tool, not a launcher runtime dependency. The two
stages let a standard SVG renderer generate the region map used for color fits.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import re
import xml.etree.ElementTree as ET

import cv2
import numpy as np
from PIL import Image
import vtracer

NS = 'http://www.w3.org/2000/svg'
ET.register_namespace('', NS)


def write_json(path: Path, value: object) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf8')


def tag(name: str) -> str:
    return f'{{{NS}}}{name}'


def region_color(index: int) -> tuple[int, int, int]:
    return ((index * 67) % 251 + 2, (index * 113) % 251 + 2, (index * 197) % 251 + 2)


def hex_color(value: np.ndarray | tuple[int, int, int]) -> str:
    return '#' + ''.join(f'{int(v):02x}' for v in np.clip(np.rint(value), 0, 255))


def prepare(source: Path, work: Path) -> None:
    work.mkdir(parents=True, exist_ok=True)
    rgba = np.asarray(Image.open(source).convert('RGBA')).copy()
    height, width = rgba.shape[:2]
    # Preserve real color boundaries while removing low-amplitude raster grain.
    rgb = cv2.bilateralFilter(rgba[:, :, :3], 9, 18, 4)
    binary = (rgba[:, :, 3] >= 128).astype(np.uint8)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(binary, 8)
    if count < 2:
        raise ValueError('Source has no visible silhouette')
    largest = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    binary = (labels == largest).astype(np.uint8)
    binary = cv2.morphologyEx(binary, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)))
    cleaned = np.dstack([rgb, binary * 255])
    cleaned[binary == 0, :3] = 0
    Image.fromarray(cleaned).save(work / 'cleaned.png')
    settings = dict(colormode='color', hierarchical='stacked', mode='spline', filter_speckle=4, color_precision=6, layer_difference=16, corner_threshold=60, length_threshold=3.5, max_iterations=10, splice_threshold=45, path_precision=3)
    vtracer.convert_image_to_svg_py(str(work / 'cleaned.png'), str(work / 'traced.svg'), **settings)
    root = ET.parse(work / 'traced.svg').getroot()
    paths = list(root.iter(tag('path')))
    if len(paths) >= 251:
        raise ValueError('Region map palette capacity exceeded')
    for index, path in enumerate(paths, 1):
        path.set('fill', hex_color(region_color(index)))
    ET.ElementTree(root).write(work / 'regions.svg', encoding='utf-8', xml_declaration=True)
    metadata = dict(source=str(source.resolve()), sourceSha256=hashlib.sha256(source.read_bytes()).hexdigest(), width=width, height=height, pathCount=len(paths), traceSettings=settings)
    write_json(work / 'source.json', metadata)
    print(json.dumps(metadata, ensure_ascii=False))


def fit_fill(points: np.ndarray, values: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray, float]:
    """Fit one noise-free directional color field to an original visible region."""
    center = points.mean(axis=0)
    normalized = (points - center) / 1254.0
    matrix = np.column_stack([np.ones(len(points)), normalized])
    keep = np.ones(len(points), dtype=bool)
    for _ in range(3):
        fit = np.linalg.lstsq(matrix[keep], values[keep], rcond=None)[0]
        residual = np.linalg.norm(matrix @ fit - values, axis=1)
        cutoff = max(float(np.quantile(residual, 0.92)), 3.0)
        keep = residual <= cutoff
    directions, singular, colors = np.linalg.svd(fit[1:], full_matrices=False)
    axis = directions[:, 0]
    delta = singular[0] * colors[0]
    projection = normalized @ axis
    low, high = np.quantile(projection[keep], [0.005, 0.995])
    start, end = center + axis * low * 1254.0, center + axis * high * 1254.0
    first, last = fit[0] + delta * low, fit[0] + delta * high
    variation = float(np.max(np.abs(last - first)))
    return np.vstack([start, end]), first, last, variation


def finish(work: Path, output: Path) -> None:
    metadata = json.loads((work / 'source.json').read_text(encoding='utf8'))
    source = np.asarray(Image.open(metadata['source']).convert('RGBA'))
    region_map = np.asarray(Image.open(work / 'regions.png').convert('RGBA'))
    root = ET.parse(work / 'traced.svg').getroot()
    paths = list(root.iter(tag('path')))
    root.set('viewBox', f"0 0 {metadata['width']} {metadata['height']}")
    root.set('role', 'img')
    root.set('aria-labelledby', 'moko-title moko-description')
    title = ET.Element(tag('title'), {'id': 'moko-title'})
    title.text = 'Moko Launcher — 茉可'
    description = ET.Element(tag('desc'), {'id': 'moko-description'})
    description.text = 'Vector reconstruction of the v9 mascot. Cat ears only; red-orange eyes, gold hairclip, teal collar, and a small smile.'
    defs = ET.Element(tag('defs'))
    root.insert(0, title)
    root.insert(1, description)
    root.insert(2, defs)
    fitted, solid = 0, 0
    region_info = []
    for index, path in enumerate(paths, 1):
        path.set('id', f'shape-{index:03d}')
        mask = np.all(region_map[:, :, :3] == region_color(index), axis=2) & (region_map[:, :, 3] > 250) & (source[:, :, 3] > 250)
        interior = cv2.erode(mask.astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool)
        if int(interior.sum()) < 12:
            interior = mask
        y, x = np.nonzero(interior)
        if len(x) < 3:
            continue
        # Subsample only for fitting; geometry remains at source resolution.
        stride = max(1, len(x) // 30000)
        points = np.column_stack([x[::stride], y[::stride]]).astype(np.float64)
        values = source[y[::stride], x[::stride], :3].astype(np.float64)
        mean = np.median(values, axis=0)
        path.set('fill', hex_color(mean))
        info = dict(id=path.get('id'), visiblePixels=int(mask.sum()), fill=path.get('fill'))
        translation = re.fullmatch(r'translate\(([-\d.]+)[, ]+([-\d.]+)\)', path.get('transform', ''))
        if len(points) >= 100 and translation:
            endpoints, first, last, variation = fit_fill(points, values)
            if variation >= 4.0:
                tx, ty = map(float, translation.groups())
                endpoints -= np.array([tx, ty])
                gradient_id = f'paint-{index:03d}'
                gradient = ET.SubElement(defs, tag('linearGradient'), dict(id=gradient_id, gradientUnits='userSpaceOnUse', x1=f'{endpoints[0,0]:.3f}', y1=f'{endpoints[0,1]:.3f}', x2=f'{endpoints[1,0]:.3f}', y2=f'{endpoints[1,1]:.3f}'))
                ET.SubElement(gradient, tag('stop'), {'offset': '0', 'stop-color': hex_color(first)})
                ET.SubElement(gradient, tag('stop'), {'offset': '1', 'stop-color': hex_color(last)})
                path.set('fill', f'url(#{gradient_id})')
                fitted += 1
                info['fill'] = path.get('fill')
            else:
                solid += 1
        else:
            solid += 1
        region_info.append(info)
    # Refit the tiny smile as one clean quadratic stroke. Color tracing would
    # otherwise retain antialias fragments around its three-pixel-wide edge.
    mouth_box = (600, 925, 661, 953)
    left, top, right, bottom = mouth_box
    mouth_rgb = source[top:bottom, left:right, :3].astype(np.float64)
    mouth_mask = (mouth_rgb[:, :, 0] < 180) & (mouth_rgb[:, :, 1] < 100) & (mouth_rgb[:, :, 2] < 85)
    yy, xx = np.nonzero(mouth_mask)
    if len(xx) > 30:
        xx = xx.astype(np.float64) + left
        yy = yy.astype(np.float64) + top
        center_x = (xx.min() + xx.max()) / 2
        half_width = (xx.max() - xx.min()) / 2
        normalized_x = (xx - center_x) / half_width
        curve = np.polyfit(normalized_x, yy, 2)
        y0, ym, y1 = np.polyval(curve, [-1, 0, 1])
        control_y = 2 * ym - (y0 + y1) / 2
        mouth_width = min(3.5, max(2.8, len(xx) / (2 * half_width + 1)))
        face = next(p for p in paths if p.get('id') == 'shape-003')
        # The face's common fill is solid in this source, so the patch removes
        # only old mouth-edge fragments and meets the surrounding field exactly.
        if not face.get('fill', '').startswith('url('):
            ET.SubElement(root, tag('path'), {'id': 'smile-cleanup', 'd': f'M{left} {top}H{right}V{bottom}H{left}Z', 'fill': face.get('fill')})
            ET.SubElement(root, tag('path'), {'id': 'smile', 'd': f'M{xx.min():.3f} {y0:.3f}Q{center_x:.3f} {control_y:.3f} {xx.max():.3f} {y1:.3f}', 'fill': 'none', 'stroke': '#7b2113', 'stroke-width': f'{mouth_width:.3f}', 'stroke-linecap': 'round'})
    output.parent.mkdir(parents=True, exist_ok=True)
    ET.indent(root, space='  ')
    ET.ElementTree(root).write(output, encoding='utf-8', xml_declaration=True)
    metadata.update(svg=str(output.resolve()), svgSha256=hashlib.sha256(output.read_bytes()).hexdigest(), gradientCount=fitted, solidRegions=solid, svgBytes=output.stat().st_size, regions=region_info)
    write_json(work / 'vector.json', metadata)
    print(json.dumps({k: metadata[k] for k in ['pathCount', 'gradientCount', 'solidRegions', 'svgBytes']}, ensure_ascii=False))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=['prepare', 'finish'])
    parser.add_argument('--work', type=Path, required=True)
    parser.add_argument('--source', type=Path)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    if args.stage == 'prepare':
        if not args.source:
            parser.error('--source is required for prepare')
        prepare(args.source, args.work)
    else:
        if not args.output:
            parser.error('--output is required for finish')
        finish(args.work, args.output)


if __name__ == '__main__':
    main()
