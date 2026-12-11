"""Builds issues/tiles-coarse-stand-ins-check/arrival.jpg from scene-stills/{actual,expected}-ground-<t>s.jpg.

  npm run scene:stills -- --views=ground --at=1,3,4 actual="look=sky,sun" expected="look=sky,sun&coarse=hide"
  python3 scripts/coarse-tiles-figure.py

Each panel is labeled, and a red arrow marks where the nearest post stands. Needs ImageMagick.
"""
import math, os, subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STILLS = os.path.join(ROOT, 'scene-stills')
OUT = os.path.join(ROOT, 'issues', 'tiles-coarse-stand-ins-check', 'arrival.jpg')
W, H, BAR = 960, 540, 40
# The nearest post in a 960 x 540 panel, and where the arrow starts.
POST, FROM = (314, 330), (470, 190)
CREDITS = 'Map data: Google; Data CSUMB SFML, CA OPC; Data MBARI; Landsat / Copernicus; Data SIO, NOAA, U.S. Navy, NGA, GEBCO; Data LDEO-Columbia, NSF, NOAA; IBCAO'


def arrow(start, end, head=22):
    angle = math.atan2(end[1] - start[1], end[0] - start[0])
    left = (end[0] - head * math.cos(angle - 0.45), end[1] - head * math.sin(angle - 0.45))
    right = (end[0] - head * math.cos(angle + 0.45), end[1] - head * math.sin(angle + 0.45))
    return ['-stroke', 'red', '-strokewidth', '6', '-fill', 'red', '-draw', f'line {start[0]},{start[1]} {end[0]},{end[1]}',
            '-strokewidth', '1', '-draw', f'polygon {end[0]},{end[1]} {left[0]:.0f},{left[1]:.0f} {right[0]:.0f},{right[1]:.0f}']


def panel(name, seconds, label, note):
    out = os.path.join(STILLS, f'_panel-{name}-{seconds}.png')
    command = ['magick', os.path.join(STILLS, f'{name}-ground-{seconds}s.jpg'), '-resize', f'{W}x{H}!']
    command += arrow(FROM, (POST[0] + 14, POST[1] - 12))
    command += ['-stroke', 'none', '-fill', 'red', '-undercolor', 'white', '-pointsize', '22', '-annotate', f'+{FROM[0] - 10}+{FROM[1] - 12}', f' {note} ']
    command += ['-gravity', 'North', '-background', 'white', '-splice', f'0x{BAR}', '-fill', 'black', '-undercolor', 'none', '-pointsize', '24', '-annotate', '+0+7', label, out]
    subprocess.run(command, check=True)
    return out


rows = []
for seconds in ('1', '3', '4'):
    actual = panel('actual', seconds, f'Actual, {seconds} s after the tileset loads', 'the posts stand here' if seconds != '4' else 'the posts')
    expected = panel('expected', seconds, f'Expected, {seconds} s after the tileset loads', 'the posts')
    row = os.path.join(STILLS, f'_row-{seconds}.png')
    subprocess.run(['magick', actual, expected, '+append', row], check=True)
    rows.append(row)
footer = os.path.join(STILLS, '_footer.png')
subprocess.run(['magick', '-size', f'{2 * W}x34', 'xc:white', '-gravity', 'Center', '-fill', 'black', '-pointsize', '16', '-annotate', '0', CREDITS, footer], check=True)
subprocess.run(['magick', *rows, footer, '-append', '-quality', '86', OUT], check=True)
print(OUT)
