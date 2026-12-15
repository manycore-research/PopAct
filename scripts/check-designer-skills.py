"""Check the three Studio packages against an unpacked designer skills directory."""
import argparse
import hashlib
import json
from pathlib import Path


def files(root):
    return {p.relative_to(root).as_posix(): p for p in root.rglob("*")
            if p.is_file() and p.name != ".DS_Store" and "__pycache__" not in p.parts}


def digest(path):
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()


def destination(source, target, path):
    if source == "product-video-orchestration" or path == "SKILL.md" or path.startswith("agents/"):
        return path
    if source == "scene-build-draft" and path.startswith("references/") and path in target:
        # Check the Blender reference first when the Studio API has a namesake.
        if "blender/" + path not in target:
            return path
    if path.endswith("/SKILL.md"):
        return "blender/" + path.removesuffix("SKILL.md") + "workflow.md"
    return "blender/" + path


def check(source_root, studio_root, baseline):
    errors = []
    for source_name, entry in baseline.items():
        source = files(source_root / source_name)
        target = files(studio_root / entry["studio"])
        if not source or not target:
            errors.append(f"{source_name}: missing source or target package")
            continue
        # Pin the file list as well as the inputs reviewed for this release.
        signature = "\n".join(f"{key} {digest(source[key])}" for key in sorted(source))
        if hashlib.sha256(signature.encode()).hexdigest() != entry["source_digest"]:
            errors.append(f"{source_name}: designer release differs from the reviewed package")
        remaining = dict(target)
        for path, original in source.items():
            if path in entry["replaced_provider_files"]:
                continue
            dest = destination(source_name, target, path)
            actual = remaining.pop(dest, None)
            expected = entry["adapted"].get(path, digest(original))
            if actual is None or digest(actual) != expected:
                errors.append(f"{entry['studio']}/{dest}: missing or changed")
        for path in sorted(set(remaining) | set(entry["studio_adapters"])):
            if path not in remaining or digest(remaining[path]) != entry["studio_adapters"].get(path):
                errors.append(f"{entry['studio']}/{path}: unreviewed adapter change")
    return errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--studio", type=Path, default=Path(__file__).resolve().parents[1] / "src/skills")
    args = parser.parse_args()
    baseline = json.loads(Path(__file__).with_name("designer-skills-20261210.json").read_text())
    issues = check(args.source, args.studio, baseline)
    if issues:
        raise SystemExit("\n".join(issues))
    print("All three packages match the reviewed designer release and Studio API adaptations.")
