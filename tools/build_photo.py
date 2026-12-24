"""Makes data/earth-*.webp and data/lines.bin. python tools/build_photo.py <folder with earth-blue-marble.jpg, earth-night.jpg, earth-topology.png> <node_modules with world-atlas and topojson-client>"""
import sys, json, gzip, subprocess, numpy as np, cv2
src, mods = sys.argv[1:3]; out = __file__.rsplit("/", 2)[0] + "/data/"
day = cv2.imread(f"{src}/earth-blue-marble.jpg"); cv2.imwrite(out + "earth-day.webp", day, [cv2.IMWRITE_WEBP_QUALITY, 84])
n = cv2.imread(f"{src}/earth-night.jpg").astype(np.float32); b, g, r = n[..., 0], n[..., 1], n[..., 2]
# The picture paints the ground blue; what is redder than that is lamp light.
lamp = np.clip((r - .30 * b - .12 * g - 14) / 62, 0, 1) ** .9; lamp[: int(2048 * .08)] = 0; lamp[int(2048 * .82):] = 0
cv2.imwrite(out + "earth-lamps.webp", (lamp * 255).astype(np.uint8), [cv2.IMWRITE_WEBP_QUALITY, 80])
cv2.imwrite(out + "earth-relief.webp", cv2.imread(f"{src}/earth-topology.png", 0), [cv2.IMWRITE_WEBP_QUALITY, 90])
js = "const t=require('%s/topojson-client'),w=require('%s/world-atlas/countries-50m.json'),c=w.objects.countries;console.log(JSON.stringify([t.mesh(w,c,(a,b)=>a===b).coordinates,t.mesh(w,c,(a,b)=>a!==b).coordinates]))" % (mods, mods)
parts = []
for kind in json.loads(subprocess.check_output(["node", "-e", js])):
    seg = [(p, q) for l in kind for p, q in zip(l[:-1], l[1:]) if abs(p[0] - q[0]) < 180 and not (abs(p[0]) > 179.99 and abs(q[0]) > 179.99) and p[1] > -89 and q[1] > -89]
    parts.append(np.round(np.array(seg, float).reshape(-1, 2) * [182, 364]).astype("<i2"))
# number of coast points, then coast segments, then border segments: longitude * 182, latitude * 364
open(out + "lines.bin", "wb").write(gzip.compress(np.array([len(parts[0])], "<u4").tobytes() + b"".join(p.T.tobytes() for p in parts), 9)); print([len(p) for p in parts])
