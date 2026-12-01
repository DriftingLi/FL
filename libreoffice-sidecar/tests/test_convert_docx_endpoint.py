"""sidecar /convert-docx 端点的契约测试（#2976）。

只测「上传 → 调 LibreOffice → 回块」这段接线：真正的 soffice 调用与 HTML 解析分别由
docx_to_html 与 docx_blocks 自己的用例覆盖，这里把它们替换成固定产物，判据是端点的
请求校验、错误面与响应形状（{success, version, blocks, media}）。
"""

from __future__ import annotations

import io
import os
import sys
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

import app as sidecar  # noqa: E402

HTML = """<html><body>
<p>第一段</p>
<h1>标题</h1>
<img src="data:image/png;base64,aGk=" alt="图" />
</body></html>"""


def fake_docx_to_html(input_path: str, output_dir: str):
    """替掉 soffice：直接在 outdir 里放一份固定 HTML"""
    os.makedirs(output_dir, exist_ok=True)
    html_path = os.path.join(output_dir, "sample.html")
    with open(html_path, "w", encoding="utf-8") as f:
        f.write(HTML)
    return html_path, ""


class ConvertDocxEndpointTest(unittest.TestCase):
    def setUp(self):
        self.client = sidecar.app.test_client()

    def upload(self, filename: str, content: bytes = b"PK\x03\x04 docx"):
        data = {"file": (io.BytesIO(content), filename)}
        return self.client.post("/convert-docx", data=data, content_type="multipart/form-data")

    def test_requires_file_field(self):
        resp = self.client.post("/convert-docx", data={}, content_type="multipart/form-data")
        self.assertEqual(resp.status_code, 400)
        self.assertFalse(resp.get_json()["success"])

    def test_rejects_non_docx_extension(self):
        resp = self.upload("方案.pdf")
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.get_json()["error"], "仅支持 .docx 文件")

    def test_returns_blocks_and_media(self):
        with mock.patch.object(sidecar, "docx_to_html", side_effect=fake_docx_to_html):
            resp = self.upload("方案.docx")
        self.assertEqual(resp.status_code, 200)
        body = resp.get_json()
        self.assertTrue(body["success"])
        self.assertEqual(body["version"], sidecar.docx_blocks.BLOCKS_VERSION)
        types = [block["type"] for block in body["blocks"]]
        self.assertEqual(types, ["paragraph", "heading", "image"])
        # 图片地址在块里是相对键，字节走顶层 media（落盘与回填 URL 归 Go 侧）
        self.assertEqual(body["blocks"][2]["src"], body["media"][0]["src"])
        self.assertIn("base64", body["media"][0])

    def test_reports_conversion_failure_as_500(self):
        with mock.patch.object(
            sidecar, "docx_to_html", return_value=(None, "LibreOffice 转换 docx 失败(rc=1)")
        ):
            resp = self.upload("方案.docx")
        self.assertEqual(resp.status_code, 500)
        body = resp.get_json()
        self.assertFalse(body["success"])
        self.assertIn("LibreOffice", body["error"])


if __name__ == "__main__":
    unittest.main()
