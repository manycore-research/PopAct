# 使用客户端配置的图生 API

上游 ready.json 给出已选资产及对应输入图。两种宿主都保留该清单；配置缺失、授权范围和任务结果单独记在执行记录里。

1. 对本次获准图生的资产调用 `list_3d_generation_apis`。只选返回列表中支持 `image` 的配置。用户指定配置或模型时，按实际返回的 ID 和型号精确选择。如果指定项不可用，说明原因，用本地资产或本地几何继续搭建。没有图生配置时也走本地流程。
2. 选择提交目标时把工具返回的配置数组存为 apis.json。在 blender 目录运行 `python scripts/plan_generation.py 输入目录/ready.json apis.json`。指定配置或模型时附加 `--profile-id 配置ID` 或 `--model 型号`，两者可同时使用。脚本在符合指定条件的图生配置中按客户端顺序选择。输出中 local 的资产留给本地制作。保留原候选的评分、类别和裁图。
3. 对每个就绪原型调用 `start_3d_generation`。传 mode=image、选中的 target（profileId、provider、model）、expectedProvider=target.provider、list_skills 返回的 skill 名称和 source。为每次生成意图分配独立的 requestId，重试沿用原值。在 PopAct 项目中带 targetProjectId。imageAttachment 只传本次获准的原图或裁图，含文件名 name、mime 及 Base64 字节 data；需要用户自己选图时省略附件。配置与凭据由客户端管理。
4. 自定义配置会直接提交并由其账户计费。用户只要求询价时调用 `quote_3d_generation`。返回 submitted 时保存 taskId，使用 `get_3d_generation` 按 pollAfterMs 查询。若返回 quoted，按已确认的报价用原 requestId 和 quoteId 调用 `generate_3d_model`。提交状态不明时核对原任务，避免重复付费。等待期间继续搭支撑、地形与相机。
5. localState 为 STORED 后，在 PopAct 用 localAssetId 放置实例。在 Blender 分支用 `export_local_model` 导出该 GLB，按实际路径导入工作工程，检查朝向、尺度与支点。同形资产复用一次生成结果。
