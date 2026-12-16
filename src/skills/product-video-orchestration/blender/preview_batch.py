"""Plan and encode motion previews for an existing renderer. Frame intervals are inclusive."""
import argparse
import json
import subprocess
from pathlib import Path


def motion_ranges(value, frame_count):
    if not isinstance(value, list):
        raise ValueError("motion must be [start_frame, end_frame] or a list of such inclusive ranges")
    if len(value) == 2 and all(type(x) is int for x in value):
        value = [value]
    for pair in value:
        if (not isinstance(pair, list) or len(pair) != 2
                or any(type(x) is not int for x in pair)
                or not 1 <= pair[0] < pair[1] <= frame_count):
            raise ValueError(f"Invalid motion range {pair!r}. Use frames 1–{frame_count} with the start before the end")
    merged = []
    for first, last in sorted(value):
        if merged and first <= merged[-1][1] + 1:
            merged[-1][1] = max(merged[-1][1], last)
        else:
            merged.append([first, last])
    return merged


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("request", type=Path)
    parser.add_argument("--frame-count", type=int, required=True)
    parser.add_argument("--fps", type=float, default=24)
    parser.add_argument("--frames-dir", type=Path, help="encode frame_NNNN.png from this directory")
    parser.add_argument("--output-dir", type=Path)
    parser.add_argument("--ffmpeg", default="ffmpeg")
    args = parser.parse_args()
    if args.frame_count < 1 or args.fps <= 0:
        parser.error("frame count and fps must be positive")
    if bool(args.frames_dir) != bool(args.output_dir):
        parser.error("--frames-dir and --output-dir are used together")
    request = json.loads(args.request.read_text(encoding="utf-8-sig"))
    keys = request.get("frames", [])
    if not isinstance(keys, list) or any(type(f) is not int or not 1 <= f <= args.frame_count for f in keys):
        parser.error("invalid key frame")
    runs = motion_ranges(request.get("motion", []), args.frame_count)
    frames = {1, args.frame_count, *keys}
    clips = []
    for first, last in runs:
        frames.update(range(first, last + 1))
        clips.append({"first": first, "last": last, "file": f"preview-{first:04d}-{last:04d}.mp4"})
    if args.frames_dir:
        for f in frames:
            if not (args.frames_dir / f"frame_{f:04d}.png").is_file():
                parser.error(f"missing frame {f}")
        args.output_dir.mkdir(parents=True, exist_ok=True)
        for c in clips:
            subprocess.run([args.ffmpeg, "-v", "error", "-n", "-framerate", str(args.fps),
                "-start_number", str(c["first"]), "-i", str(args.frames_dir / "frame_%04d.png"),
                "-frames:v", str(c["last"] - c["first"] + 1), "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2",
                "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
                str(args.output_dir / c["file"])], check=True)
    print(json.dumps({"frames": sorted(frames), "clips": clips}, ensure_ascii=False))


if __name__ == "__main__":
    main()
