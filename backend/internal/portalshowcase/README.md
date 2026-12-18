# 解决方案和客户案例

## 发布准备

1. 备份数据库及私有素材卷，应用 000102 迁移。首次部署先把 PORTAL_CASES 和 PORTAL_SOLUTIONS 设为 off，确认授权及业务资料后按栏目开启。开关由后端读取，变更需重启。
2. 服务进程需要 ffmpeg、ffprobe 和可写的 PORTAL_MEDIA_DIR。Compose 挂载独立卷至 /data/private-showcase。多进程部署必须共享同一私有目录，禁止静态托管该目录。监测剩余空间、失败任务和超时租约。
3. 默认本地暂存上传分片。使用私有 R2 暂存时向服务注入 SHOWCASE_PRIVATE_R2_BUCKET、SHOWCASE_PRIVATE_R2_ENDPOINT、SHOWCASE_PRIVATE_R2_ACCOUNT、SHOWCASE_PRIVATE_R2_KEY 和 SHOWCASE_PRIVATE_R2_SECRET。设置未完成上传清理规则。最终原件和输出仍保存在私有卷。
4. 用测试文件检查分片、封面、转码、Range、草稿隔离、授权撤销、询盘邮件及三语页面。媒体接口不得由 CDN 缓存。审核员应核实项目归属、订单对应、敏感信息、字幕与音频授权。核实记录只留在后台。
5. 回退优先关闭栏目并保留数据。down 迁移会删除新增表，仅用于隔离环境或有完整备份的回退演练。

## 本地验证

在 backend 执行 go test ./internal/portalshowcase。设置 SHOWCASE_TEST_VIDEO 可附加真实本地视频转码测试。测试数据、私有数据库及原件禁止提交仓库。
