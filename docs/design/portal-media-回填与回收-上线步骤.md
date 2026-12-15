# 官网产品图片迁对象存储与回收的上线步骤（ADR-0116）

> 一次可重复执行的批量回填 + 回收 + 核对。两个命令都是默认 dry-run、`-write` 才写、退出码 0 干净 / 1 有失败。
> 命令随本后端镜像构建在 `/app/bin/` 下（`backend/Dockerfile`）。
> 本文命令框里的「跑出来的样子」是形态示意，数字以生产实际为准。

## 0. 前置

| # | 判据 | 验法 |
| --- | --- | --- |
| 1 | 新镜像已上生产 | `docker exec forklift-backend-prod ls -l /app/bin/backfill-portal-product-media /app/bin/portal-media-cleanup` |
| 2 | 迁移 000100 已跑 | `docker exec forklift-backend-prod /app/bin/migrate version` 或查 `portal_product_media` 有 `storage_url` / `byte_size` 两列 |
| 3 | sidecar 活着 | `docker exec forklift-libreoffice-prod wget -qO- http://127.0.0.1:8000/health` |
| 4 | 存储配置与服务同源 | `docker exec forklift-backend-prod printenv STORAGE_DRIVER R2_BUCKET R2_PUBLIC_DOMAIN R2_ENDPOINT` |
| 5 | LIBREOFFICE_SIDECAR_URL 非空 | `docker exec forklift-backend-prod printenv LIBREOFFICE_SIDECAR_URL` |

```sql
-- 列查询：期望 storage_url / byte_size 两行
SELECT column_name, data_type, is_nullable FROM information_schema.columns
 WHERE table_name = 'portal_product_media' AND column_name IN ('storage_url','byte_size','content')
 ORDER BY column_name;
```

回填前记下基线（用于对账）：

```sql
SELECT count(*) AS rows,
       count(*) FILTER (WHERE storage_url <> '') AS object_rows,
       count(*) FILTER (WHERE content IS NOT NULL) AS legacy_rows,
       COALESCE(SUM(octet_length(content)), 0) AS legacy_bytes,
       pg_size_pretty(pg_total_relation_size('portal_product_media')) AS relation_size
  FROM portal_product_media;
```

## 1. 回填 dry-run

```bash
COMPOSE="docker compose --env-file .env -f deploy/docker-compose.prod.yml"
$COMPOSE run --rm backend /app/bin/backfill-portal-product-media
```

期望：`=== 合计 N 行；已回填 0，跳过 0，失败 0；源 X 字节 → 目标 0 字节`，并且字段里写明 dry-run。
确认 N 与库里的 legacy_rows 一致；不一致就停下查原因（表/列没建好或连接串不对）。

## 2. 回填 `-write`（不清空 content）

```bash
$COMPOSE run --rm backend /app/bin/backfill-portal-product-media -write
```

逐行往 stdout 打 `[failed] <id> <原因>` 的才需处理；末尾有 `=== 失败清单` 时退出码 1，修好原因重跑即可（幂等）。

核对（行数、大小、对象数）：

```sql
SELECT count(*) AS rows,
       count(*) FILTER (WHERE storage_url <> '') AS object_rows,
       count(*) FILTER (WHERE storage_url = '' AND content IS NOT NULL) AS pending_rows,
       COALESCE(SUM(byte_size), 0) AS object_bytes,
       COALESCE(SUM(octet_length(content)), 0) AS legacy_bytes
  FROM portal_product_media;
```

期望：`pending_rows = 0`；`legacy_bytes` 还是原来的值（回填不清 content）；`object_bytes` 显著小于源大小（PNG 应缩 5–15 倍）。

抽样验活：

```bash
# 取一个媒体 id（随便挑一个）
docker exec forklift-backend-prod psql "$DATABASE_URL" -c \
  "SELECT id, storage_url, type, byte_size FROM portal_product_media WHERE storage_url <> '' ORDER BY created_at DESC LIMIT 5;"
# 公开产品图片：302 到对象 URL；跟随请求得 200 且 Content-Type 为 image/webp
curl -sI https://api.gdyidao.cn/api/portal/product-images/<id>
```

后台管理页随机打开几款产品的封面、详情图，确认不出现破图；抽一个已上架产品列表页确认官网图片 302 后正常显示。

## 3. 回收 dry-run

```bash
$COMPOSE run --rm backend /app/bin/portal-media-cleanup
```

期望：`孤儿媒体` 的「行 / 字节」与回填前查询估得的未引用行量级相符（生产上线前观测到约 73 行 / 22 MB，具体以当前库为准）；
`dry-run（只清点）` 字样必须在，且 `已删 0 行`。

## 4. 回收 `-write`

```bash
$COMPOSE run --rm backend /app/bin/portal-media-cleanup -write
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

## 5. 仅当确认无回滚需求后：迁移 000101

- 000101 是独立 PR：`DROP COLUMN content`，并删除 `Media.Content` 字段与双读回退代码（`ImageContent` 里读遗留 content 的分支、回填命令对 content 的选取等）。
- 000101 之前回滚：回退后端镜像即回到「写 PG / 读 PG」的旧行为；000101 之后回滚需要从 pg_dump 恢复 `content` 列——**必须确认完成才做**。
- 上线后等至少 24h（覆盖守护至少一轮 6h 周期与首轮回收），确认公开/后台图片正常、无人引用被删错，才开 000101。

## 6. 日常运维

- 守护 `portal-product-media-cleanup` 每 6 小时跑一轮（`backend/internal/api/deps.go` 登记）；只清 24h 前创建且无人引用的媒体行与对象。
- 手动再跑一轮：`$COMPOSE run --rm backend /app/bin/portal-media-cleanup -write`（dry-run 先看数字）。
