# PopAct 工程 API

建场步骤、条件和产物使用[建场入口](../SKILL.md)。脚本命令从包内 blender/ 目录解析。

- 用 create_project(generating=true) 和 open_project 开始；已有项目用 set_scene_generation。get_active_scene 返回工程修订和对象 ID。按本次输入指定的原型范围查询和放置已有资产。
- 从产品参考图建场时，先按主体轮廓、孔槽和装配关系选择原生体块或 scene_run_python。首期的盒体、CAD 面板正面贴标使用 [set_part_decal](../references/product-decal.md)。已有资产和图生结果通过 addAssetInstances 放置。
- 用户提供 Blender 建模调用参数时，通过 get_blender_modeling_workflow 和 map_blender_model 将原建模调用映射到 PopAct；旋转体和拱墙的参数映射见[截面 API](../references/profile-modeling.md)。原截面、网格或材质需要 Blender 时，执行相应的 Blender 步骤，通过 import_local_model 和 update_scene.addAssetInstances 放置产物。保留工作工程和根节点。
- PopAct 原生对象用 update_scene.addModels 和 changes[].appendParts 组织零件。按实例分配对象 ID，外围布景使用 surroundings。
- 以 set_view、export_viewport 取得指定修订的视图。通过 get_active_scene 合并现有时间线后用 update_scene.cinematography 保存镜头与角色轨道，以 preview_timeline 核对实际帧。工程在后台建场时，用 export_timeline 检查实际视频帧，并在建场结束前用 export_project_file 保存已验证修订。交付、失败或取消时用 set_scene_generation 结束建场。
