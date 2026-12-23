export default {
  "agent.projectConnectionHint": "复制提示词并发到 Agent 对话，即可连接 PopAct MCP 并继续操作此项目。",
  "agent.projectConnectionTarget": "在本对话中使用 PopAct MCP 的 get_active_scene，传入 {\"projectId\":\"{projectId}\"}。只有返回的 scene.projectId 与该 ID 一致时才确认连接成功，并告诉我项目名称。把这个 projectId 作为本对话后续 PopAct 操作的目标。连接时只读取场景，等我给出具体编辑指令再修改。若读取失败，请报告实际错误。如果我已切换页面，请让我在 PopAct 中打开该项目后重试。",
  "agent.projectConnectionPrompt": "请将当前 Agent 对话连接到下方配置对应的 PopAct MCP。先查找 popact 的 get_active_scene（按需加载工具的客户端先搜索该名称）。即使能找到工具，也请核对已注册服务的 command、args 和 env 是否与下方一致。如果服务缺失或参数不一致，按当前客户端支持的方式添加或更新名为 popact 的 stdio 服务，原样保留 command、args 的顺序以及 env 的所有键和值，保留客户端的其他设置，然后重新加载服务。\n\n在 WorkBuddy 中，若服务已配置但当前对话没有工具，用 ToolSearch 查找 workbuddy_request_mcp_connection，传入 {\"servers\":[\"popact\"]}。连接后重新查找工具。如果需要我信任服务、手动设置、重启客户端或新开对话，请给出具体步骤，并保留下面的项目验证指令供我继续使用。\n\n本机 MCP 配置：\n{config}\n\n{projectPrompt}",
  "agent.copyConnectionFailed": "无法复制项目接入提示词，请重试。",
};
