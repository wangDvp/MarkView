# MarkView 项目约定

## GitHub 发版

- 用户明确要求发布 GitHub Release 时，默认使用 GitHub Actions 打包并上传附件，跳过本机直传。沿用 `.github/workflows/release-v*-assets.yml` 的手动触发方式。
- 按 [发布说明](docs/RELEASING.md) 在本地生成校验基准。工作流从本次标签对应的提交打包，核对提交、Release 草稿和两个 ZIP 的 SHA-256 后，补传缺少的附件。
- 发布前确认扩展包、源码包和 `SHA256SUMS.txt` 均已上传，且大小和摘要与本地一致。发布后核对公开 Release 的标签和下载链接。
