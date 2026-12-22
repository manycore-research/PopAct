# PopAct scene project API

Use the scene-build entry point for steps, conditions, and deliverables. Resolve script commands from the package's `blender/` directory. [Scene build](../SKILL.md)

- Start a new project with `create_project(generating=true)`. For an existing project, start generation with `set_scene_generation`. Read its revision and object IDs with `get_active_scene`. Find and place assets within the requested reuse scope.
- For product references, choose native primitives or `scene_run_python` based on silhouette, openings, and assembly. Use `set_part_decal` for supported flat box and CAD panel decals. Place local and generated assets through `addAssetInstances`. [Product decals](../references/product-decal.md)
- For user-supplied Blender modeling calls, read `get_blender_modeling_workflow` and map the original calls with `map_blender_model`. When the original profile, mesh, or material requires Blender, complete its modeling step, then place the result with `import_local_model` and `update_scene.addAssetInstances`. Keep the work project and root. [Profile API](../references/profile-modeling.md)
- Organize native models with `update_scene.addModels` and `changes[].appendParts`. Give each selectable instance its own object ID. Use role `surroundings` for peripheral scenery.
- Use `set_view` and `export_viewport` to verify views from the intended revision. Read and merge the existing timeline with `get_active_scene` and `update_scene.cinematography`. Verify actual frames with `preview_timeline`. For a project building in the background, inspect exported video frames with `export_timeline`. Save the verified revision with `export_project_file` before ending generation. Close generation with `set_scene_generation` on completion, failure, or cancellation.
