# 官网中英俄业务术语

六类 JSON 词表（配件按电气液压和其他配件分为两个文件）随服务编译。产品、解决方案和客户案例使用相同的匹配器。术语不影响界面语言包。修改后运行测试并重新构建后端。

- protect 用于品牌和数字后的单位。程序还原占位符，校验顺序及数量。品牌别名可以写进 aliases。避免将多义词登记为无条件品牌。
- exact 用于无歧义的完整字段。长文中只提供翻译参考，允许俄语变格。
- hint 只在原文命中时提供参考，不自动替换。低可信度片段留在本地复核清单。
- 每条都需要 zh、en、ru、strategy。中文和别名全局唯一。按最长匹配，原始型号、富文本标记和人工译文仍走原有保护规则。

## 增量核对

在 FL/backend 目录运行。输入为本地 JSON 数组，每行对象包含 code、draft 和可选 live，两份内容只需 name_zh、model、description。先按产品编号去重并核对服务端总数。不要提交快照、扫描结果或密钥。

```sh
go run ./cmd/portal-glossary -input products.json -out baseline.json
go run ./cmd/portal-glossary -input next.json -previous baseline.json -out delta.json
```

用最近一次全量报告作基线。相同字段在草稿和已发布版本中只计一次。命中数按产品去重，候选是扣除已知词后的中文片段，可能有残词。输出文件须用新文件名。全量报告另存为下一次基线。

## 可选的 DeepSeek 辅助核对

在本地环境提供 PORTAL_TRANSLATION_TEST_DEEPSEEK_KEY。下列示例只把至少三款产品共有的候选中文词发往 DeepSeek，不发送产品编号及完整上下文。先检查候选词是否适合发送。返回的建议只写入本地文件。复核译法和语境后再手动编辑词表。

```sh
node ../scripts/portal-glossary-suggest.mjs delta.json suggestions.json 3
go run ./cmd/portal-glossary -input next.json -previous baseline.json -suggestions suggestions.json -out review.json
go test ./cmd/portal-glossary ./internal/portalglossary ./internal/portalproduct ./internal/portalshowcase
```

如需实测，另设 PORTAL_GLOSSARY_FIXTURE 为包含六款回归产品的本地快照绝对路径，需包括中英俄名称、型号、简介及已有富文本。运行 go test -count=1 -run TestGlossaryLive ./internal/portalproduct。仅在本地内存库模拟已授权的字段替换，真实模型调用会产生费用。
