# 官网产品图片迁对象存储与回收的上线步骤（ADR-0116）

> 回填（`backfill-portal-product-media`）已在生产完成；000101 `DROP COLUMN content` 随本 PR 落地，部署后由启动迁移自动执行且不可逆。
> 本文保留回收命令的跑法与核对查询，以及 000101 之后的状态说明。
> 回收命令默认 dry-run、`-write` 才写、退出码 0 干净 / 1 有失败；随本后端镜像构建在 `/app/bin/` 下（`backend/Dockerfile`）。
> 本文命令框里的「跑出来的样子」是形态示意，数字以生产实际为准。

## 0. 前置

| # | 判据 | 验法 |
| --- | --- | --- |
| 1 | 新镜像已上生产 | `docker exec forklift-backend-prod ls -l /app/bin/portal-media-cleanup` |
| 2 | 迁移已跑到 000101 | `docker exec forklift-backend-prod /app/bin/migrate status`（`当前迁移版本: 101`），或查 `portal_product_media` 有 `storage_url` / `byte_size` 两列、无 `content` 列 |
| 3 | sidecar 活着 | `docker exec forklift-libreoffice-prod wget -qO- http://127.0.0.1:8000/health` |
| 4 | 存储配置与服务同源 | `docker exec forklift-backend-prod printenv STORAGE_DRIVER R2_BUCKET R2_PUBLIC_DOMAIN R2_ENDPOINT` |
| 5 | LIBREOFFICE_SIDECAR_URL 非空 | `docker exec forklift-backend-prod printenv LIBREOFFICE_SIDECAR_URL` |

> **为什么运维命令用 `docker exec` 而不是 `docker compose run --rm backend`**：`compose run` 会按
> `docker-compose.prod.yml` 的服务定义注入内置 `postgres` 服务的 `DATABASE_URL`（`postgres:5432`），
> 而生产实际库在外部主机（`172.17.1.240`）；`docker exec` 进正在运行的后端容器，用的才是生产连接串与存储配置。

```sql
-- 列查询：期望只有 storage_url / byte_size 两行，没有 content
SELECT column_name, data_type, is_nullable FROM information_schema.columns
 WHERE table_name = 'portal_product_media' AND column_name IN ('storage_url','byte_size','content')
 ORDER BY column_name;
```

当前状态核对（000101 之后）：

```sql
SELECT count(*) AS rows,
       count(*) FILTER (WHERE storage_url <> '') AS object_rows,
       count(*) FILTER (WHERE storage_url = '') AS empty_url_rows,
       COALESCE(SUM(byte_size), 0) AS object_bytes,
       pg_size_pretty(pg_total_relation_size('portal_product_media')) AS relation_size
  FROM portal_product_media;
```

期望：`object_rows = rows`、`empty_url_rows = 0`（生产回填后 349/349，`object_bytes` 约 15.2 MB）。

## 1. 回收 dry-run

```bash
docker exec forklift-backend-prod /app/bin/portal-media-cleanup
```

期望：`孤儿媒体` 的「行 / 字节」与查询估得的未引用行量级相符（生产上线时观测到约 72 行 / 22 MB，具体以当前库为准）；
`dry-run（只清点）` 字样必须在，且 `已删 0 行`。

## 2. 回收 `-write`

```bash
docker exec forklift-backend-prod /app/bin/portal-media-cleanup -write
```

随后核对（应为 0 行遗留孤儿）：

```sql
WITH refs AS (
  SELECT jsonb_array_elements_text(COALESCE(live->'detail_images'->'common','[]'::jsonb)) AS id FROM portal_products
  UNION SELECT jsonb_array_elements_text(COALESCE(live->'detail_images'->'zh','[]'::jsonb)) FROM portal_products
  UNION SELECT jsonb_array_elements_text(COALESCE(live->'detail_images'->'en','[]'::jsonb)) FROM portal_products
  UNION SELECT jsonb_array_elements_text(COALESCE(live->'detail_images'->'ru','[]'::jsonb)) FROM portal_products
  UNION SELECT live->>'cover' FROM portal_products
  UNION SELECT live->>'image2' FROM portal_products
  UNION SELECT live->>'image3' FROM portal_products
  UNION SELECT draft->>'cover' FROM portal_products
  UNION SELECT draft->>'image2' FROM portal_products
  UNION SELECT draft->>'image3' FROM portal_products
  UNION SELECT jsonb_array_elements_text(COALESCE(draft->'detail_images'->'common','[]'::jsonb)) FROM portal_products
  UNION SELECT jsonb_array_elements_text(COALESCE(draft->'detail_images'->'zh','[]'::jsonb)) FROM portal_products
  UNION SELECT jsonb_array_elements_text(COALESCE(draft->'detail_images'->'en','[]'::jsonb)) FROM portal_products
  UNION SELECT jsonb_array_elements_text(COALESCE(draft->'detail_images'->'ru','[]'::jsonb)) FROM portal_products
)
SELECT count(*) FROM portal_product_media m
 WHERE m.storage_url <> '' AND m.created_at < now() - interval '24 hours'
   AND m.id NOT IN (SELECT id FROM refs WHERE id IS NOT NULL);
```

抽样验活：

```bash
# 公开产品图片：302 到对象 URL；跟随请求得 200 且 Content-Type 为 image/webp
curl -sI https://api.gdyidao.cn/api/portal/product-images/<id>
```

后台管理页随机打开几款产品的封面、详情图，确认不出现破图；抽一个已上架产品列表页确认官网图片 302 后正常显示。

## 3. 000101 `DROP COLUMN content`（随本 PR 落地，部署即自动执行）

- 000101 删除 `portal_product_media.content`，并移除 `Media.Content` 落库字段、`ImageContent` 的遗留 content 回退分支、回填命令 `backfill-portal-product-media` 与 `BackfillMedia`。
- 000100 之前：回滚只需回退后端镜像（写 PG / 读 PG 的旧行为）。**000101 之后回滚需要从 pg_dump 恢复 `content` 列数据**，结构可由 000101 down 恢复（列可空）。
- 生产回填核对（421 行全部有 `storage_url`、`pending_rows = 0`）已完成，才开 000101；之后图片只在对象存储，`storage_url=''` 的行不可读、由回收任务按异常行跳过。

## 4. 日常运维

- 守护 `portal-product-media-cleanup` 每 6 小时跑一轮（`backend/internal/api/deps.go` 登记）；只清 24h 前创建且无人引用的媒体行与对象。
- 手动再跑一轮：`docker exec forklift-backend-prod /app/bin/portal-media-cleanup -write`（dry-run 先看数字）。
- 回填命令已退役，不再随镜像构建。