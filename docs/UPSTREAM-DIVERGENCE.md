# 与上游 minshop 的分叉记录

上游基线见 `.minshop-upstream`。合并上游时逐条核对；只记录对**上游拥有的文件**的修改（`src/themes/qiwu/`、`docs/`、`.claude/` 是本店自有，不记）。

| 文件 | 改了什么 | 为什么 |
| --- | --- | --- |
| `.github/workflows/publish-create-minshop.yml` | 删除 | 上游发布 npm 脚手架用，本店不需要 |
| `.github/workflows/deploy.yml` | 新增 | 推送 main 自动校验、迁移、部署 |
| `theme.config.json` | `default` → `qiwu` | 选中本店主题 |
| `package.json` / `package-lock.json` | 新增依赖 `lxgw-wenkai-webfont@1.7.0` | 霞鹜文楷自托管（V1-SPEC §5） |
| `public/licenses/LXGW-WenKai-OFL.txt` | 新增 | OFL 要求随字体分发许可证 |
| `src/features/storefront/controls/ProductGallery.astro` | 缩略图 `aria-label`；轨道 `role=region` + `aria-label` + `tabindex=0` | 上游在 axe 下不合格（V1-SPEC §5），建议回馈上游 |
