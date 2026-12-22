# 从宿主派发复测

本机 PopAct 启动后，复测宿主将本轮清单通过标准输入传给 `node scripts/dispatch-retest.cjs`。脚本使用本机 PopAct 会话鉴权；开发环境先运行 `npm run build:node`。路径相对于调用宿主的工作目录，三个客户端须能读取参考素材。

```json
{
  "agents": ["Codex", "Claude Code", "WorkBuddy"],
  "briefPath": "/path/to/brief.md",
  "referencePaths": ["/path/to/reference.jpg"]
}
```

宿主已有用户确认时，清单另带 `confirmation` 对象。其 `status` 为 `confirmed`，`recordId` 指向原确认事件，`briefSha256` 来自用户当时确认的 UTF-8 正文（保留原换行），`scope` 可记录获准的服务或费用范围。重派时沿用原确认哈希。缺少记录可省略该对象。有确认记录但本次正文已变，客户端会展示新条款。

宿主脚本一次读取正文，向每个目标发送同一份内容与记录。PopAct 为每次派发保存任务包，将其路径和完整性哈希带入目标客户端的原生任务草稿。每个目标返回自己的派发结果；`proceed` 和 `ask` 分别表示可以直接制作和需要先确认。派发回执只表示客户端启动请求已发出。普通发图沿用原建模流程。

## 绑定已有聊天

总控知道目标客户端及其原生会话 ID 时，用 `targets` 代替 `agents`。每项填写 `agent` 和 `chatId`，后者取该客户端的会话 ID（提交消息钩子的 `session_id`）。例如 `"targets": [{"agent":"Codex","chatId":"<目标会话 ID>"}]`。沿用相同的委托、素材及确认记录；绑定入口不会启动新聊天。

宿主脚本向目标客户端的用户配置注册一次 `UserPromptSubmit` 命令钩子，保留其他钩子。Codex 使用 `CODEX_HOME/hooks.json`，Claude Code 和 WorkBuddy 分别使用各自配置目录的 `settings.json`。总控与客户端须使用相同的本机配置目录。客户端需已加载并允许该钩子；首次安装按客户端的钩子信任及重新加载机制生效。绑定回执仅表示已登记目标。

收到图时，钩子按客户端名和当前会话 ID 查绑定。命中后，助手用本条消息实际附件的路径或单图原始字节执行校验。按派发时冻结的原图哈希逐张比对，匹配后一次性领取委托。仅有预览、附件字节不一致或图片数量不一致时保留待领取状态。没有绑定的会话不返回复测上下文。重新绑定同一个目标时以最新委托为准。

## 正式产品片集中验收

使用 agents 新建草稿或 targets 绑定已有聊天时，在清单顶层增加 `"review":{"aspect":"4:5","requiredSubjects":["机身轮廓","细节特写"]}` 启用集中验收。宿主注册同一聊天的 Stop 钩子，回执的 reviewDirectory 为本次独立目录。新草稿提交时按末尾的一次性 review ticket 绑定实际会话。使用支持 Stop 继续当前回合的原生客户端，启用并信任新增钩子后再开始。验收宿主需要可解码 H.264、输出 PNG 及 libx264 的 FFmpeg；可在 review.ffmpeg 指定完整可执行路径。PopAct 随包的精简编码器不具备全部解码能力。

首轮从 0 ms 完整导出时间线，保存原生工程包及视频回执到 first.json。Stop 钩子按工程内可见镜头提取起中末帧、生成原速切点短段，检查解码后的像素画幅，将证据目录发回同一会话。review.json 记录逐项结论及实际检查帧。返修时在更新后的工程导出相同帧率的全片和工程包；宿主保留两个版本，复拍并等待 recheck.json。以 completed.json 判定验收结束；中止时写 cancelled.json 记录原因。仅有首轮消息或聊天结束均不能作为验收通过的回执。

首轮依据 Skill 四项评分运行宿主备图命令（路径由任务包提供）：`python3 scripts/prepare-retest-inputs.py 原图 scores.json receipts.json 新输出目录 --skill 已安装建场Skill目录`。receipts.json 的 assetScope 使用 reference-only 或 library-allowed，localModels 和 generationApis 存当时的真实查询回执。脚本复算总分，保留评分和回执；纯本地路线直接生成空清单。有图生候选时优先使用 STUDIO_RETEST_PYTHON，否则探测当前 Python 和本机 Codex 运行时。缺少 Pillow 或裁图失败时修正环境再以同一输出路径重试。

评分差异单独复测。运行 `python3 scripts/compare-retest-scores.py 委托正文 原图 原版SKILL.md 适配版SKILL.md 新目录 --model 模型名 --effort medium`，将启动六次模型调用。宿主冻结四份输入的哈希，交替运行两个版本，每版三个独立会话，保存原始回答、分项合计、路线及同版是否跨过 79 分线。该命令与正式制作分开执行。脚本使用本机 Codex CLI 和已有账号鉴权。
