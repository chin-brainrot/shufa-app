"""Stitch overlapping handscroll photos (pure translation, reading right-to-left) into one wide image.

Input: <dir>/o01.jpg ... oNN.jpg ; page k+1 shows the area to the LEFT of page k.
Translation between consecutive pages is estimated with ORB matches (mode of dx).
"""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np


def estimate_shift(a, b):
    """dx such that x_a = x_b + dx for matching content (b is left of a, so dx < 0)."""
    orb = cv2.ORB_create(8000)
    ga = cv2.cvtColor(a, cv2.COLOR_BGR2GRAY)
    gb = cv2.cvtColor(b, cv2.COLOR_BGR2GRAY)
    ka, da = orb.detectAndCompute(ga, None)
    kb, db = orb.detectAndCompute(gb, None)
    m = cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=True).match(da, db)
    d = np.array(
        [[ka[x.queryIdx].pt[0] - kb[x.trainIdx].pt[0], ka[x.queryIdx].pt[1] - kb[x.trainIdx].pt[1]] for x in m]
    )
    sel = d[np.abs(d[:, 1]) < 6]
    h, edges = np.histogram(sel[:, 0], bins=np.arange(sel[:, 0].min() - 2, sel[:, 0].max() + 3, 2))
    k = h.argmax()
    c = sel[(sel[:, 0] >= edges[k] - 3) & (sel[:, 0] <= edges[k + 1] + 3)]
    return float(np.median(c[:, 0])), float(np.median(c[:, 1])), int(len(c))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("pages_dir", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--n", type=int, default=16)
    ap.add_argument("--y0", type=int, default=60)
    ap.add_argument("--y1", type=int, default=2020)
    a = ap.parse_args()
    imgs = [cv2.imread(str(a.pages_dir / f"o{i:02d}.jpg"))[a.y0 : a.y1] for i in range(1, a.n + 1)]
    offs = [0.0]
    info = []
    for k in range(a.n - 1):
        dx, dy, n = estimate_shift(imgs[k], imgs[k + 1])
        offs.append(offs[-1] + dx)
        info.append((k + 1, dx, dy, n))
        print(k + 1, "->", k + 2, "dx=%.1f dy=%.1f n=%d" % (dx, dy, n))
    mn = min(offs)
    W = int(round(max(o + imgs[0].shape[1] for o in offs) - mn))
    H = imgs[0].shape[0]
    canvas = np.full((H, W, 3), 255, np.uint8)
    for k in range(a.n - 1, -1, -1):
        x = int(round(offs[k] - mn))
        canvas[:, x : x + imgs[k].shape[1]] = imgs[k]
    cv2.imwrite(str(a.out), canvas, [cv2.IMWRITE_JPEG_QUALITY, 93])
    json.dump({"offsets": [o - mn for o in offs], "width": W, "height": H, "info": info}, open(str(a.out) + ".json", "w"))
    print("stitched", W, H)


main()
