# CodexBridge v0.1.68 发布 checklist

这份清单面向“真正发版当天”。建议按顺序执行，并在每项后面手动打勾。

## 发版前

- [ ] 工作区已 clean，确认没有不想带进首发版本的临时改动
- [ ] `package.json` 版本号确认是 `0.1.68`
- [ ] `CHANGELOG.md` 已与本次发布内容一致
- [ ] `docs/release-notes.zh-CN.md` 已与本次发布内容一致
- [ ] GitHub Releases 下载文件名与 README 中的下载说明一致

## 依赖与测试

- [ ] 已执行 `npm install`
- [ ] 已执行 `npm test`
- [ ] 全量测试通过

## 打包与 smoke

- [ ] 已执行 `npm run release:package-smoke`
- [ ] 打包成功
- [ ] smoke 成功
- [ ] `release/` 目录中已生成本次 smoke 报告
- [ ] 打开 smoke 报告，确认没有未处理的失败项

## 打包产物人工验收

### 更新

- [ ] 打开打包后的应用
- [ ] 点击“检查更新”，确认来源、包名、状态都能正常显示
- [ ] 如果当前确实存在更新，验证安装流程至少能进入预期状态
- [ ] 检查 `logs/update.log` 是否按预期生成

### 快照

- [ ] 导出一份配置快照
- [ ] 在快照列表里查看详情，确认差异预览正常
- [ ] 勾选只恢复“模型”区块，确认选择性恢复有效

### 回滚

- [ ] 写入一次 Codex 配置并验证“恢复 Codex 配置”可用
- [ ] 写入一次 Claude 配置并验证“恢复 Claude Code 备份”可用
- [ ] 确认“最近备份一键回滚”入口与提示正常

### 文档与界面

- [ ] README 中的文档链接都可打开
- [ ] 首次向导显示正常，跳转按钮可用
- [ ] FAQ / 版本说明 / Changelog 与界面实际行为一致

## GitHub Release 准备

- [ ] 已准备好 Release 标题：`CodexBridge v0.1.68`
- [ ] 已准备好 Release 正式文案
- [ ] 已准备好要上传的打包产物
- [ ] 已确认各平台产物名称正确
- [ ] 已确认是否需要勾选 `Latest release`

## GitHub Release 发布

- [ ] 创建 tag：`v0.1.68`
- [ ] 创建 Release
- [ ] 粘贴正式发布文案
- [ ] 上传各平台打包产物
- [ ] 检查下载链接是否可用
- [ ] 发布 Release

## 发布后

- [ ] 打开公开 Release 页面自查一次
- [ ] 检查 README 下载链接是否已指向最新版本
- [ ] 本地留存：
  - [ ] smoke 报告
  - [ ] 发布文案
  - [ ] 本次打包产物校验结果

## 建议附带材料

- `docs/github-release-v0.1.68.zh-CN.md`
- `docs/release-notes.zh-CN.md`
- `docs/release-reliability-audit.zh-CN.md`
- `CHANGELOG.md`
