"""Write synthetic Sentinel-2-like tiled, deflate-compressed GeoTIFFs with one overview level.

Usage: python3 write_tif.py OUT_DIR X0 Y0 HALF EPSG
"""
import sys
import numpy as np
import tifffile

out, x0, y0, half, epsg = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4]), int(sys.argv[5])
VEG = {"blue": 400, "green": 800, "red": 500, "nir": 3500, "swir": 2000}
PANEL = {"blue": 900, "green": 900, "red": 800, "nir": 1100, "swir": 1000}


def geotags(res):
    keys = [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, epsg]
    return [
        (33550, "d", 3, (res, res, 0.0), False),
        (33922, "d", 6, (0.0, 0.0, 0.0, x0, y0, 0.0), False),
        (34735, "H", len(keys), keys, False),
    ]


def grid(res):
    n = int(round(2 * half / res))
    c = (np.arange(n) + 0.5) * res - half
    dx, dy = np.meshgrid(c, -c)
    return n, dx, dy


def write(name, res, fn):
    n, dx, dy = grid(res)
    data = fn(dx, dy).astype(np.uint16)
    with tifffile.TiffWriter(f"{out}/{name}.tif") as tw:
        tw.write(data, tile=(256, 256), compression="zlib", photometric="minisblack", extratags=geotags(res))
        tw.write(data[::2, ::2], tile=(256, 256), compression="zlib", photometric="minisblack", subfiletype=1)


block = lambda dx, dy: (np.abs(dx) <= 500) & (np.abs(dy) <= 500)
for date in ("before", "after"):
    for band in VEG:
        res = 20 if band == "swir" else 10
        write(f"{date}_{band}", res, lambda dx, dy, b=band, d=date: np.where((d == "after") & block(dx, dy), PANEL[b], VEG[b]))
    for pol, base in (("vv", 0.05), ("vh", 0.01)):
        n, dx, dy = grid(10)
        data = np.where((date == "after") & block(dx, dy), base * 10, base).astype(np.float32)
        with tifffile.TiffWriter(f"{out}/{date}_{pol}.tif") as tw:
            tw.write(data, tile=(256, 256), compression="zlib", photometric="minisblack", extratags=geotags(10))
    write(f"{date}_scl", 20, lambda dx, dy, d=date: np.where((d == "after") & (dx < -1200) & (dy > 1200), 9, 4))
print("ok")
