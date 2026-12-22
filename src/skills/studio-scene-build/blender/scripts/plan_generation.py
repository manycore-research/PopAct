"""Match ready images to enabled PopAct image-generation profiles, without submitting tasks."""
import argparse
import json
from pathlib import Path


def asset_routes():
    path = Path(__file__).resolve().parents[1] / "references" / "asset-routes.json"
    return json.loads(path.read_text(encoding="utf-8"))


def plan_generation(ready, apis, profile_id=None, model=None):
    profiles = [
        api for api in apis
        if "image" in api["modes"] and api.get("profileId") and api.get("model")
        and api.get("provider")
        and (profile_id is None or api["profileId"] == profile_id)
        and (model is None or api["model"] == model)
    ]
    profile = next(iter(profiles), None)
    plan = []
    for asset in ready:
        if profile is None:
            plan.append({**asset, "route": "local"})
        else:
            target = {key: profile[key] for key in ("profileId", "provider", "model")}
            plan.append({**asset, "route": "studio", "target": target})
    return plan


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ready", type=Path)
    parser.add_argument("apis", type=Path)
    parser.add_argument("--profile-id", help="Use only this PopAct configuration")
    parser.add_argument("--model", help="Use only this configured model")
    args = parser.parse_args()
    ready, apis = (json.loads(path.read_text(encoding="utf-8-sig"))
                   for path in (args.ready, args.apis))
    print(json.dumps(plan_generation(ready, apis, args.profile_id, args.model), ensure_ascii=False, indent=2))
