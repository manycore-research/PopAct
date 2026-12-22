"""Run paired scoring-only Codex sessions. No Studio connection or generation calls are needed."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory


ITEMS = ("dryer", "nozzle", "diffuser")
LIMITS = (30, 30, 30, 10)


def read_scores(message):
    rows = json.loads(message)["items"]
    if sorted(row["id"] for row in rows) != sorted(ITEMS):
        raise ValueError("Expected each of dryer, nozzle and diffuser exactly once")
    for row in rows:
        scores = row["scores"]
        if len(scores) != 4 or not all(type(v) is int and 0 <= v <= n for v, n in zip(scores, LIMITS)):
            raise ValueError("Invalid scores: " + row["id"])
        row["total"] = sum(scores)
        expected = "图生" if row["total"] >= 79 else "Blender"
        if row["route"] != expected:
            raise ValueError(f"{row['id']}: route does not match the recorded score")
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("brief", "reference", "original_skill", "adapted_skill", "output"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--model", required=True)
    parser.add_argument("--effort", default="medium")
    parser.add_argument("--codex", default="codex")
    args = parser.parse_args()
    inputs = {name: getattr(args, name).read_bytes() for name in ("brief", "reference", "original_skill", "adapted_skill")}
    args.output.mkdir(parents=True, exist_ok=False)
    metadata = {"model": args.model, "effort": args.effort, "sha256": {
        key: hashlib.sha256(value).hexdigest() for key, value in inputs.items()}}
    (args.output / "inputs.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    result = {}
    # Each invocation starts from a fresh private directory containing only this case's image.
    for trial in range(1, 4):
        for variant in (("original", "adapted") if trial % 2 else ("adapted", "original")):
            prompt = ("只做读图评分，不执行制作，不调用工具。按下方交付要求和建场规则分别给 dryer、nozzle、diffuser 评分。"
                      '只返回 JSON，格式 {"items":[{"id":"dryer","scores":[整数,整数,整数,整数],"route":"图生或Blender"}]}。\n'
                      + inputs["brief"].decode() + "\n" + inputs[variant + "_skill"].decode())
            key = f"{variant}-{trial}"
            with TemporaryDirectory() as tmp:
                root = Path(tmp)
                image = root / ("reference" + args.reference.suffix)
                image.write_bytes(inputs["reference"])
                answer = root / "answer.json"
                schema = root / "schema.json"
                schema.write_text(json.dumps({"type": "object", "additionalProperties": False, "required": ["items"],
                    "properties": {"items": {"type": "array", "items": {"type": "object", "additionalProperties": False,
                        "required": ["id", "scores", "route"], "properties": {
                            "id": {"type": "string", "enum": list(ITEMS)},
                            "scores": {"type": "array", "items": {"type": "integer"}},
                            "route": {"type": "string", "enum": ["图生", "Blender"]}}}}}}), encoding="utf-8")
                subprocess.run([args.codex, "exec", "--ignore-user-config", "--skip-git-repo-check", "--ephemeral",
                                "--sandbox", "read-only", "-m", args.model, "-c",
                                "model_reasoning_effort=" + json.dumps(args.effort),
                                "--output-schema", str(schema), "-o", str(answer), "-i", str(image), "-"], cwd=root, input=prompt,
                               text=True, check=True, stdout=subprocess.DEVNULL)
                raw = answer.read_text(encoding="utf-8")
            (args.output / (key + ".json")).write_text(raw, encoding="utf-8")
            result[key] = read_scores(raw)
    summary = {}
    for item in ITEMS:
        pair = {}
        for variant in ("original", "adapted"):
            rows = [next(r for r in result[f"{variant}-{i}"] if r["id"] == item) for i in range(1, 4)]
            pair[variant] = {"totals": [r["total"] for r in rows], "routes": [r["route"] for r in rows],
                             "withinVersionCrossesThreshold": len({r["route"] for r in rows}) > 1}
        summary[item] = pair
    (args.output / "comparison.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
