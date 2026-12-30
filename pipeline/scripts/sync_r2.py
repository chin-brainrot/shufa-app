"""Sync web/public/data/ to Cloudflare R2 (or any S3-compatible CDN bucket)
to break past the 1 GB GitHub Pages artifact limit.

Usage examples:
  1. Generate recommended R2 CORS policy JSON:
     python pipeline/scripts/sync_r2.py --print-cors

  2. Dry-run sync using rclone (recommended, fastest parallel transfers):
     python pipeline/scripts/sync_r2.py --tool rclone --dest r2:shufa-data --dry-run

  3. Execute sync using AWS CLI against Cloudflare R2:
     python pipeline/scripts/sync_r2.py --tool aws \
       --dest s3://shufa-data \
       --endpoint-url https://<ACCOUNT_ID>.r2.cloudflarestorage.com

Then build the frontend pointing at your R2 public/custom domain:
  VITE_DATA_BASE_URL=https://data.example.com npm run build
"""

import argparse
import json
import subprocess
import sys
from pathlib import Path

CORS_POLICY = [
    {
        "AllowedOrigins": ["*"],
        "AllowedMethods": ["GET", "HEAD"],
        "AllowedHeaders": ["*"],
        "ExposeHeaders": ["ETag", "Content-Length"],
        "MaxAgeSeconds": 86400,
    }
]


def run_cmd(cmd: list[str], dry_run: bool = False) -> None:
    print("+", " ".join(cmd))
    if dry_run:
        return
    res = subprocess.run(cmd, check=False)
    if res.returncode != 0:
        sys.exit(res.returncode)


def main() -> None:
    parser = argparse.ArgumentParser(description="Sync web/public/data/ to Cloudflare R2 / S3 CDN")
    parser.add_argument(
        "--data-dir",
        type=Path,
        default=Path(__file__).resolve().parent.parent.parent / "web" / "public" / "data",
    )
    parser.add_argument("--tool", choices=["rclone", "aws"], default="rclone")
    parser.add_argument("--dest", help="Destination bucket (e.g. r2:shufa-data or s3://shufa-data)")
    parser.add_argument("--endpoint-url", help="S3 endpoint URL (required for --tool aws on R2)")
    parser.add_argument("--dry-run", action="store_true", help="Print commands without uploading")
    parser.add_argument("--print-cors", action="store_true", help="Print R2 CORS JSON policy and exit")
    args = parser.parse_args()

    if args.print_cors:
        print(json.dumps(CORS_POLICY, indent=2))
        return

    if not args.dest:
        parser.error("--dest is required unless --print-cors is set")

    data_dir: Path = args.data_dir
    if not (data_dir / "meta.json").exists():
        sys.exit(f"ERROR: meta.json not found in {data_dir}")

    dest = args.dest.rstrip("/")

    if args.tool == "rclone":
        # 1. Upload immutable/versioned images & JSON indexes first
        cmd_assets = [
            "rclone",
            "sync",
            str(data_dir),
            dest,
            "--exclude",
            "meta.json",
            "--transfers",
            "24",
            "--checkers",
            "32",
            "--header-upload",
            "Cache-Control: public, max-age=31536000",
        ]
        if args.dry_run:
            cmd_assets.append("--dry-run")
        run_cmd(cmd_assets)

        # 2. Upload meta.json last with short/no-cache header so clients never read a new meta before files exist
        cmd_meta = [
            "rclone",
            "copyto",
            str(data_dir / "meta.json"),
            f"{dest}/meta.json",
            "--header-upload",
            "Cache-Control: no-cache, max-age=0, must-revalidate",
        ]
        if args.dry_run:
            cmd_meta.append("--dry-run")
        run_cmd(cmd_meta)
    else:
        base_aws = ["aws", "s3"]
        if args.endpoint_url:
            base_aws.extend(["--endpoint-url", args.endpoint_url])

        cmd_assets = [
            *base_aws,
            "sync",
            str(data_dir),
            dest,
            "--exclude",
            "meta.json",
            "--cache-control",
            "public, max-age=31536000",
        ]
        if args.dry_run:
            cmd_assets.append("--dryrun")
        run_cmd(cmd_assets)

        cmd_meta = [
            *base_aws,
            "cp",
            str(data_dir / "meta.json"),
            f"{dest}/meta.json",
            "--cache-control",
            "no-cache, max-age=0, must-revalidate",
        ]
        if args.dry_run:
            cmd_meta.append("--dryrun")
        run_cmd(cmd_meta)

    print("\nSync finished. Build frontend with:")
    print("  VITE_DATA_BASE_URL=https://<your-r2-domain> npm run build")


if __name__ == "__main__":
    main()
