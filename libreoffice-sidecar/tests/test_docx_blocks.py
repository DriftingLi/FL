"""docx 正文块解析器（HTML → 块）的契约测试。

测试输入是 tests/fixtures/sample.html —— 一份由 tests/fixtures/make_sample_docx.py
生成 sample.docx、再经 LibreOffice 导出 HTML 得到的固定产物；测试只跑纯函数，
不依赖 LibreOffice、不联网。样本怎么重新生成见契约说明。
"""

from __future__ import annotations

import base64
import hashlib
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from docx_blocks import BLOCKS_VERSION, html_to_blocks  # noqa: E402

FIXTURE = HERE / "fixtures" / "sample.html"


def text_of(runs: list[dict]) -> str:
    return "".join(run["text"] for run in runs)


def texts_of(block: dict) -> str:
    kind = block["type"]
    if kind in {"heading", "paragraph"}:
        return text_of(block["runs"])
    if kind == "list":
        return "\n".join(text_of(item["runs"]) for item in block["items"])
    if kind == "table":
        return "\n".join(
            texts_of(inner)
            for row in block["rows"]
            for cell in row
            for inner in cell["blocks"]
        )
    return ""


class SampleDocumentTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.html = FIXTURE.read_text(encoding="utf-8")
        cls.parsed = html_to_blocks(cls.html)
        cls.blocks = cls.parsed["blocks"]

    def test_version_is_frozen(self) -> None:
        self.assertEqual(self.parsed["version"], BLOCKS_VERSION)
        self.assertEqual(BLOCKS_VERSION, 1)

    def test_block_sequence(self) -> None:
        kinds = [block["type"] for block in self.blocks]
        self.assertEqual(
            kinds,
            [
                "heading", "heading", "paragraph", "heading",
                "list", "list", "list",
                "heading", "heading", "paragraph", "image", "table",
                "paragraph", "paragraph", "paragraph", "paragraph",
                "heading", "paragraph",
            ],
        )

    def test_heading_levels_and_text(self) -> None:
        headings = [
            (block["level"], text_of(block["runs"]))
            for block in self.blocks
            if block["type"] == "heading"
        ]
        self.assertEqual(
            headings,
            [
                (1, "叉车维修培训 · Word 正文解析样本"),
                (1, "一、培训要求"),
                (2, "（一）安全须知"),
                (2, "（二）图示与表格"),
                (3, "1. 接管位置"),
                (1, "二、附录"),
            ],
        )

    def test_paragraph_text_and_inline_marks(self) -> None:
        paragraph = self.blocks[2]
        self.assertEqual(paragraph["type"], "paragraph")
        self.assertEqual(
            text_of(paragraph["runs"]),
            "本样本用于锁定文档解析契约。请把粗体、斜体、粗斜体与官网链接都解析出来。"
            "第一行末尾有换行。\n第二行继续，行内文字应可连续读。",
        )
        bold = [run["text"] for run in paragraph["runs"] if run.get("bold")]
        italic = [run["text"] for run in paragraph["runs"] if run.get("italic")]
        links = [
            (run["text"], run["href"])
            for run in paragraph["runs"]
            if run.get("href")
        ]
        self.assertIn("粗体", bold)
        self.assertIn("粗斜体", bold)
        self.assertIn("斜体", italic)
        self.assertIn("粗斜体", italic)
        self.assertEqual(links, [("官网链接", "https://example.com/training")])
        self.assertNotIn("\n", bold[0])

    def test_lists_keep_membership_and_order(self) -> None:
        lists = [block for block in self.blocks if block["type"] == "list"]
        self.assertEqual([block["ordered"] for block in lists], [False, False, True])
        self.assertEqual(
            [text_of(item["runs"]) for item in lists[0]["items"]],
            ["作业前检查制动与转向", "佩戴安全帽与反光背心"],
        )
        self.assertEqual(
            [text_of(item["runs"]) for item in lists[1]["items"]],
            ["夜间作业须开启警示灯", "禁止单人搬运超重件"],
        )
        self.assertEqual(
            [text_of(item["runs"]) for item in lists[2]["items"]],
            ["断电挂牌", "支撑货叉", "复核液压系统"],
        )
        for block in lists:
            for item in block["items"]:
                self.assertEqual(item["level"], 1)
                self.assertFalse(
                    text_of(item["runs"]).startswith(("1.", "•")),
                    "列表项不应带符号或序号",
                )

    def test_image_block_and_media(self) -> None:
        images = [block for block in self.blocks if block["type"] == "image"]
        self.assertEqual(len(images), 1)
        image = images[0]
        self.assertEqual(image["alt"], "接管位置")
        self.assertRegex(image["src"], r"^docx-media/[0-9a-f]{40}\.png$")
        self.assertEqual((image["width"], image["height"]), (307, 173))

        media = {entry["src"]: entry for entry in self.parsed["media"]}
        self.assertEqual(list(media), [image["src"]])
        entry = media[image["src"]]
        self.assertEqual(entry["contentType"], "image/png")
        payload = base64.b64decode(entry["base64"])
        self.assertTrue(payload.startswith(b"\x89PNG\r\n\x1a\n"))
        digest = hashlib.sha1(payload).hexdigest()
        self.assertIn(digest, image["src"])

    def test_table_merges_do_not_shift_columns(self) -> None:
        table = next(block for block in self.blocks if block["type"] == "table")
        self.assertEqual(table["columns"], 4)
        self.assertEqual([len(row) for row in table["rows"]], [4, 4, 2])

        header = table["rows"][0]
        self.assertEqual(
            [text_of(cell["blocks"][0]["runs"]) for cell in header],
            ["序号", "工具", "数量", "备注"],
        )
        for cell in header:
            self.assertEqual((cell["colspan"], cell["rowspan"]), (1, 1))
            self.assertTrue(cell["blocks"][0]["runs"][0].get("bold"))

        vertical = table["rows"][1][0]
        self.assertEqual((vertical["colspan"], vertical["rowspan"]), (1, 2))
        self.assertEqual(text_of(vertical["blocks"][0]["runs"]), "1")

        last_row = table["rows"][2]
        self.assertEqual(
            [text_of(cell["blocks"][0]["runs"]) for cell in last_row],
            ["千斤顶", "合计 3 件"],
        )
        self.assertEqual((last_row[1]["colspan"], last_row[1]["rowspan"]), (2, 1))

    def test_layout_only_content_is_dropped(self) -> None:
        body = "\n".join(texts_of(block) for block in self.blocks)
        for forbidden in (
            "文本框内容",
            "艺术字样本",
            "R=U/I",
            "目录项（应被丢弃）",
            "内部资料",
            "本样本仅用于解析契约测试",
            "第 1 页",
        ):
            self.assertNotIn(forbidden, body)

    def test_parser_is_deterministic(self) -> None:
        first = html_to_blocks(self.html)
        second = html_to_blocks(self.html)
        self.assertEqual(
            json.dumps(first, ensure_ascii=False, sort_keys=True),
            json.dumps(second, ensure_ascii=False, sort_keys=True),
        )


class SyntheticDocumentTest(unittest.TestCase):
    def test_nested_list_reports_level(self) -> None:
        html = (
            "<html><body><ul>"
            "<li>一级<ul><li>二级</li></ul></li>"
            "<li>另一个一级</li>"
            "</ul></body></html>"
        )
        block = html_to_blocks(html)["blocks"][0]
        self.assertEqual(block["type"], "list")
        self.assertEqual(
            [(item["level"], text_of(item["runs"])) for item in block["items"]],
            [(1, "一级"), (2, "二级"), (1, "另一个一级")],
        )

    def test_th_marks_header_cell(self) -> None:
        html = (
            "<html><body><table>"
            "<tr><th>列一</th><th>列二</th></tr>"
            "<tr><td colspan='2'>合并</td></tr>"
            "</table></body></html>"
        )
        table = html_to_blocks(html)["blocks"][0]
        self.assertEqual(table["columns"], 2)
        self.assertTrue(table["rows"][0][0]["header"])
        self.assertFalse(table["rows"][1][0]["header"])
        self.assertEqual(table["rows"][1][0]["colspan"], 2)

    def test_duplicate_images_share_one_media_entry(self) -> None:
        pixel = "data:image/png;base64,iVBORw0KGgo="
        html = (
            f'<html><body><p><img alt="a" src="{pixel}"/></p>'
            f'<p><img alt="b" src="{pixel}"/></p></body></html>'
        )
        parsed = html_to_blocks(html)
        images = [block for block in parsed["blocks"] if block["type"] == "image"]
        self.assertEqual(len(images), 2)
        self.assertEqual(images[0]["src"], images[1]["src"])
        self.assertEqual(len(parsed["media"]), 1)

    def test_whitespace_only_paragraph_is_dropped(self) -> None:
        html = "<html><body><p> </p><p>&#160;</p><p>正文</p></body></html>"
        self.assertEqual(len(html_to_blocks(html)["blocks"]), 1)


if __name__ == "__main__":
    unittest.main()
