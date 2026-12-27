"""Download high-res files from Wikimedia Commons by File: title and write source.json."""

import argparse
import json
import subprocess
import sys
import urllib.parse
from datetime import date
from pathlib import Path

UA = "shufa-app-pipeline/1.0 (https://github.com/chin-brainrot/shufa-app; personal calligraphy study)"


def fetch_commons_info(file_title: str) -> dict:
    if not file_title.startswith("File:"):
        file_title = "File:" + file_title
    params = urllib.parse.urlencode(
        {
            "action": "query",
            "titles": file_title,
            "prop": "imageinfo",
            "iiprop": "url|size|mime|extmetadata",
            "format": "json",
        }
    )
    url = f"https://commons.wikimedia.org/w/api.php?{params}"
    res = subprocess.run(
        ["curl", "-fsSL", "-A", UA, url],
        capture_output=True,
        text=True,
        check=True,
    )
    data = json.loads(res.stdout)
    pages = data.get("query", {}).get("pages", {})
    for pid, page in pages.items():
        if int(pid) < 0 or "imageinfo" not in page:
            raise RuntimeError(f"Commons file not found: {file_title}")
        info = page["imageinfo"][0]
        return {
            "title": page["title"],
            "url": info["url"],
            "descriptionurl": info.get("descriptionurl", ""),
            "size": info.get("size", 0),
            "width": info.get("width", 0),
            "height": info.get("height", 0),
            "mime": info.get("mime", ""),
        }
    raise RuntimeError(f"No page info for {file_title}")


def download_file(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 10000:
        print(f"  [skip] already exists: {dest.name} ({dest.stat().st_size / 1e6:.1f} MB)")
        return
    tmp = dest.with_suffix(dest.suffix + ".part")
    subprocess.run(
        ["curl", "-fSL", "--retry", "3", "-A", UA, "-o", str(tmp), url],
        check=True,
    )
    tmp.replace(dest)
    print(f"  [ok] saved {dest.name} ({dest.stat().st_size / 1e6:.1f} MB)")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--raw-dir", type=Path, default=Path(__file__).resolve().parent.parent / "raw")
    args = parser.parse_args()

    items = json.loads(args.manifest.read_text(encoding="utf-8"))
    for item in items:
        wid = item["work_id"]
        title = item["file_title"]
        print(f"==> {wid}: {title}", flush=True)
        try:
            info = fetch_commons_info(title)
            ext = Path(urllib.parse.urlparse(info["url"]).path).suffix or ".bin"
            fname = item.get("filename") or f"source{ext}"
            dest = args.raw_dir / wid / fname
            download_file(info["url"], dest)
            if item.get("write_source", True):
                src_json = {
                    "work": wid,
                    "edition": item.get("edition", ""),
                    "url": info["descriptionurl"] or f"https://commons.wikimedia.org/wiki/{urllib.parse.quote(info['title'])}",
                    "license": item.get("license", "CC BY 4.0"),
                    "holder": item.get("holder", "台北國立故宮博物院藏"),
                    "retrieved": date.today().isoformat(),
                }
                (args.raw_dir / wid / "source.json").write_text(
                    json.dumps(src_json, ensure_ascii=False, indent=2) + "\n",
                    encoding="utf-8",
                )
        except Exception as e:
            print(f"  [ERR] {wid}: {e}", file=sys.stderr, flush=True)


if __name__ == "__main__":
    main()
