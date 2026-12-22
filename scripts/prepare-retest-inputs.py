"""Prepare evaluated Studio inputs using the installed scene skill and record routing evidence."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory


def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")


def python_with_pillow():
    configured = os.environ.get("STUDIO_RETEST_PYTHON")
    runtime = Path.home() / ".cache/codex-runtimes/codex-primary-runtime/dependencies/python"
    bundled = runtime / ("python.exe" if os.name == "nt" else "bin/python")
    candidates = [configured] if configured else [sys.executable, str(bundled), shutil.which("python3")]
    for exe in dict.fromkeys(filter(None, candidates)):
        try:
            if subprocess.run([exe, "-c", "from PIL import Image, ImageOps"],
                              capture_output=True).returncode == 0:
                return exe
        except OSError:
            continue
    raise ValueError("Image candidates require Pillow. Set STUDIO_RETEST_PYTHON to a Python with PIL.")


def prepare(source, scores, receipts, output, skill):
    if output.exists():
        raise FileExistsError(output)
    rows = load(scores)
    evidence = load(receipts)
    if evidence.get("assetScope") not in ("reference-only", "library-allowed"):
        raise ValueError("Record assetScope as reference-only or library-allowed")
    if not rows or not source.is_file():
        raise ValueError("Missing scores or reference image")
    seen = set()
    for row in rows:
        values = row["scores"]
        if (len(values) != 4 or not all(type(v) is int and 0 <= v <= limit
                                        for v, limit in zip(values, (30, 30, 30, 10)))):
            raise ValueError("Invalid scores: " + row["id"])
        if not row["id"] or row["id"] in seen:
            raise ValueError("Missing or duplicate candidate id")
        seen.add(row["id"])
        total = sum(values)
        if row.get("total", total) != total:
            raise ValueError("Score total mismatch: " + row["id"])
        row["total"] = total
        expected = "图生" if total >= 79 else "Blender"
        if row["route"] != expected and not row.get("overrideReason"):
            raise ValueError("Document the authorized route override: " + row["id"])
        if row["route"] not in ("Blender", "图生"):
            raise ValueError("Unknown candidate route")
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent) as tmp:
        stage = Path(tmp) / "prepared"
        normalized = Path(tmp) / "scores.json"
        write(normalized, rows)
        if any(row["route"] == "图生" for row in rows):
            tool = skill / "blender/scripts/prepare_inputs.py"
            subprocess.run([python_with_pillow(), "-B", str(tool), str(source), str(normalized), str(stage)], check=True)
            failed = [item for item in load(stage / "preparation.json")["items"] if item.get("error")]
            if failed:
                raise ValueError("Preparation failed: " + json.dumps(failed, ensure_ascii=False))
        else:
            stage.mkdir()
            for name in ("pending", "ready"):
                write(stage / (name + ".json"), [])
            write(stage / "preparation.json", {"items": []})
        shutil.copyfile(normalized, stage / "scores.json")
        evidence.setdefault("localModels", "当时可用性未知" if evidence["assetScope"] == "library-allowed" else "范围限于参考素材")
        evidence.setdefault("generationApis", "当时可用性未知")
        write(stage / "route-receipts.json", evidence)
        stage.rename(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("source", "scores", "receipts", "output"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--skill", type=Path, required=True, help="Directory returned by get_skill")
    args = parser.parse_args()
    prepare(args.source, args.scores, args.receipts, args.output, args.skill)
