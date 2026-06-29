# CodexBridge v0.1.68

CodexBridge 首个可交付版本发布。

这个版本把项目从“本地多模型 router”收成了一个真正可用的桌面管理器：你可以在一个界面里完成模型选择、密钥管理、Codex / Claude Code 配置写入、Router 启停、更新检查、快照导出、差异预览和回滚恢复。

## 这一版适合谁

- 想把 `GPT`、`DeepSeek`、`Kimi` 和更多 OpenAI-compatible 模型放进同一个 Codex 模型栏的人
- 希望同时服务 `Codex` 和 `Claude Code` 的本地工作流用户
- 需要一个“可导出、可恢复、可回退、可诊断”的桌面交付物的人

## 主要更新

### 桌面端已经具备完整闭环

- 支持 `Codex` / `Claude Code` 配置写入
- 支持配置变更预览、确认提示、最近变更记录
- 支持更新状态面板、更新来源展示、失败恢复提示
- 支持诊断导出、日志查看、路由诊断

### 快照与回滚能力完成

- 支持导出配置快照
- 支持最近快照列表
- 支持快照详情与差异预览
- 支持按区块恢复：
  - 模型草稿
  - 桌面选项
  - 自定义模型与图片能力
- 支持最近备份一键回滚

### 自定义 provider 与能力说明更清晰

- 自定义模型表单支持实时能力提示
- 桌面端新增 provider 支持矩阵
- 可以更直观看到哪些模型能暴露给 `Claude Code`

### 首次使用与对外交付更完整

- 首次启动提供分步向导
- 向导可直接跳转到对应页面
- 已补齐：
  - 使用说明
  - FAQ
  - 版本说明
  - Changelog
  - 发布可靠性审计报告

### 发布前验收已自动化

现在可以直接运行：

```bash
npm run release:package-smoke
```

它会自动：

1. 打包当前平台产物
2. 对打包产物执行 smoke
3. 生成发布前验收报告

## 已知限制

- `Claude Code` 当前只会看到满足 `chat_completions + api_key` 的 API 路由
- 更新链路虽然已经有自动化 smoke，但真正的应用替换流程仍建议在打包产物上人工走一遍
- 快照列表当前展示最近 20 个；目录本身暂未自动清理旧快照

## 升级与回退建议

- 升级前先导出一份配置快照
- 如果升级后行为异常，优先用“按区块恢复”回退模型或桌面选项
- 如果是写入 Codex / Claude 配置后不满意，可以直接使用备份恢复入口

## 下载与使用

- Windows：使用 `CodexBridge-Windows-x64-Portable.zip`
- Mac M 系列：使用 `CodexBridge-macOS-arm64-Portable.zip`
- Mac Intel：使用 `CodexBridge-macOS-x64-Portable.zip`

macOS 如果提示“已损坏”或无法打开，请把 `CodexBridge.app` 移到“应用程序”后执行：

```bash
sudo xattr -cr /Applications/CodexBridge.app
```

## 文档入口

- `docs/user-guide.zh-CN.md`
- `docs/faq.zh-CN.md`
- `docs/release-notes.zh-CN.md`
- `docs/release-reliability-audit.zh-CN.md`
- `CHANGELOG.md`

感谢所有帮助把这个项目从“能跑”推进到“能交付”的测试、排障和收口工作。
