"""Regenerate the Sluushi drawer icon: python3 scripts/generate-sluushi-tab.py
Requires ffmpeg for PNG decoding; all tracing uses the Python standard library.
"""
from collections import defaultdict
from math import dist
from pathlib import Path
from subprocess import check_output

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'src/assets/sluushi-tab.png'
OUTPUT = SOURCE.with_suffix('.ts')
SIZE = 80


def simplify(points, tolerance=1.0):
    """Douglas-Peucker in quarter-pixel units."""
    (x, y), (u, v) = points[0], points[-1]
    dx, dy = u - x, v - y
    def error(p):
        t = max(0, min(1, ((p[0]-x)*dx + (p[1]-y)*dy) / (dx*dx + dy*dy or 1)))
        return dist(p, (x + t*dx, y + t*dy))
    i = max(range(len(points)), key=lambda j: error(points[j]))
    if error(points[i]) <= tolerance:
        return [points[0], points[-1]]
    return simplify(points[:i+1])[:-1] + simplify(points[i:])


def trace(field):
    """March the zero contour between pixel centers; link edges into closed rings."""
    links = defaultdict(list)
    coords = {}
    for y in range(-1, SIZE):
        for x in range(-1, SIZE):
            corners = [(x,y), (x+1,y), (x+1,y+1), (x,y+1)]
            vals = [field[b*SIZE+a] if 0 <= a < SIZE and 0 <= b < SIZE else -128 for a,b in corners]
            edges = []
            for i in range(4):
                j = (i+1) % 4
                if (vals[i] > 0) == (vals[j] > 0):
                    continue
                a, b = corners[i], corners[j]
                edge = tuple(sorted((a,b)))
                t = vals[i] / (vals[i] - vals[j])
                coords[edge] = tuple(round(4*(p+.5+t*(q-p))) for p,q in zip(a,b))
                edges.append(edge)
            if len(edges) == 4 and (sum(vals) > 0) != (vals[0] > 0):
                edges = edges[1:] + edges[:1]
            for a,b in zip(edges[::2], edges[1::2]):
                links[a].append(b)
                links[b].append(a)
    rings = []
    while links:
        edge = next(iter(links))
        pts = []
        while True:
            pts.append(coords[edge])
            a, b = links.pop(edge)
            edge = a if a in links else b
            if edge not in links:
                break
        ring = simplify(pts + [pts[0]])[:-1]
        if len(ring) >= 3:
            rings.append('M' + ' '.join(f'{x} {y}' for x,y in ring) + 'Z')
    return ''.join(rings)


def main():
    raw = check_output(['ffmpeg', '-nostdin', '-v', 'error', '-i', str(SOURCE),
                        '-pix_fmt', 'rgba', '-f', 'rawvideo', '-'])
    if len(raw) != SIZE*SIZE*4:
        raise ValueError('Expected an 80x80 RGBA source')
    pixels = list(zip(*[iter(raw)]*4))
    # Keep the source silhouette and negative spaces; contour two levels of lavender shadow.
    layers = [('#e2cffd', [a-124.5 for r,g,b,a in pixels]),
              ('#ccaff8', [min(a-124.5, 4*(194.5-g)) for r,g,b,a in pixels]),
              ('#b39aeb', [min(a-124.5, 4*(174.5-g)) for r,g,b,a in pixels])]
    paths = '\n'.join(f'  <path fill="{color}" fill-rule="evenodd" d="{trace(field)}"/>' for color,field in layers)
    # Use the host box: 20px in the drawer, 14px in Extras.
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 320 320">\n{paths}\n</svg>'
    if len(svg) > 8192:
        raise ValueError(f'Icon exceeds host metadata limit: {len(svg)}')
    OUTPUT.write_text(f'// Generated from sluushi-tab.png by scripts/generate-sluushi-tab.py.\nexport const tabIconSvg = `{svg}`\n')


if __name__ == '__main__':
    main()
