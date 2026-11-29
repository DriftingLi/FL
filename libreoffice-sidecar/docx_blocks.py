"""Word 导出的 HTML → docx 正文块（契约见 docs/design/2975-docx正文块契约.md）。

纯函数：只依赖输入 HTML，不读文件、不联网、不起 LibreOffice。同输入必得同输出。
契约版本见 BLOCKS_VERSION；新增块类型必须保持老产物可渲染（只增不改）。
"""

from __future__ import annotations

import base64
import hashlib
import re
from html.parser import HTMLParser

BLOCKS_VERSION = 1

_VOID_TAGS = {
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
    "meta", "param", "source", "track", "wbr",
}
_SKIP_TAGS = {"head", "style", "script", "title", "meta", "link"}
_HEADING_TAGS = {"h1": 1, "h2": 2, "h3": 3, "h4": 4, "h5": 5, "h6": 6}
_FLOW_CONTAINERS = {
    "html", "body", "div", "section", "article", "header", "footer", "main",
    "center", "blockquote", "figure", "figcaption",
}
# LibreOffice 用段落样式名当 class：目录条目落 paragraph-Contents_20_N，
# 列表符号落 ListLabel_20_N，列表项收尾落 odfLiEnd —— 都属版式噪声。
_SKIP_CLASS_PARTS = ("contents_20_", "tableofcontents")
_WHITESPACE = re.compile(r"[ \t\r\n\f\v]+")
_CLASS_RULE = re.compile(r"\.([A-Za-z_][\w-]*)\s*\{([^}]*)\}")
_DATA_URI = re.compile(r"^data:([^;,]+)?(;base64)?,(.*)$", re.S)
_EXT_BY_MIME = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/svg+xml": "svg",
    "image/bmp": "bmp",
    "image/tiff": "tif",
}
_MS_PER_PX = {"px": 1.0, "pt": 96.0 / 72.0, "cm": 96.0 / 2.54,
              "mm": 96.0 / 25.4, "in": 96.0}
_UNIT_PATTERN = re.compile(r"([0-9]*\.?[0-9]+)\s*(px|pt|cm|mm|in)?")


class _Node:
    __slots__ = ("tag", "attrs", "children")

    def __init__(self, tag: str, attrs: dict[str, str]) -> None:
        self.tag = tag
        self.attrs = attrs
        self.children: list["_Node | str"] = []

    def attr(self, name: str, default: str = "") -> str:
        return self.attrs.get(name, default)


class _TreeBuilder(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.root = _Node("#document", {})
        self._stack = [self.root]

    def handle_starttag(self, tag, attrs):
        node = _Node(tag, {k: (v if v is not None else "") for k, v in attrs})
        self._stack[-1].children.append(node)
        if tag not in _VOID_TAGS:
            self._stack.append(node)

    def handle_startendtag(self, tag, attrs):
        node = _Node(tag, {k: (v if v is not None else "") for k, v in attrs})
        self._stack[-1].children.append(node)

    def handle_endtag(self, tag):
        for depth in range(len(self._stack) - 1, 0, -1):
            if self._stack[depth].tag == tag:
                del self._stack[depth:]
                return

    def handle_data(self, data):
        self._stack[-1].children.append(data)


def _declarations(value: str) -> dict[str, str]:
    declarations: dict[str, str] = {}
    for part in value.split(";"):
        key, sep, val = part.partition(":")
        if sep:
            declarations[key.strip().lower()] = val.strip().lower()
    return declarations


def _is_bold(value: str) -> bool:
    if value in {"bold", "bolder"}:
        return True
    return value.isdigit() and int(value) >= 600


def _is_italic(value: str) -> bool:
    return value in {"italic", "oblique"}


def _marks_from_declarations(declarations: dict[str, str]) -> dict:
    marks: dict = {}
    if _is_bold(declarations.get("font-weight", "")):
        marks["bold"] = True
    if _is_italic(declarations.get("font-style", "")):
        marks["italic"] = True
    return marks


def _class_marks(html: str) -> dict[str, dict]:
    """<style> 里的 .class{font-weight:bold;font-style:italic} → class 到行内标记。"""
    styles: dict[str, dict] = {}
    for style_body in re.findall(r"<style[^>]*>(.*?)</style>", html, re.S | re.I):
        for selector, body in _CLASS_RULE.findall(style_body):
            marks = _marks_from_declarations(_declarations(body))
            if marks:
                name = selector.lower()
                styles[name] = {**styles.get(name, {}), **marks}
    return styles


def _clean_text(text: str) -> str:
    return _WHITESPACE.sub(" ", text.replace("\u00a0", " "))


def _append_run(runs: list[dict], text: str, marks: dict) -> None:
    if not text:
        return
    if runs and {k: v for k, v in runs[-1].items() if k != "text"} == marks:
        runs[-1]["text"] += text
        return
    run = {"text": text}
    run.update(marks)
    runs.append(run)


def _normalize_runs(runs: list[dict]) -> list[dict]:
    if not runs:
        return []
    runs[0]["text"] = runs[0]["text"].lstrip()
    runs[-1]["text"] = runs[-1]["text"].rstrip()
    return [run for run in runs if run["text"]]


def _length_px(value: str) -> int | None:
    match = _UNIT_PATTERN.fullmatch(value.strip())
    if not match:
        return None
    number = float(match.group(1))
    unit = match.group(2) or "px"
    return round(number * _MS_PER_PX[unit])


class _Converter:
    def __init__(self, class_marks: dict[str, dict]) -> None:
        self._class_marks = class_marks
        self._media: dict[str, dict] = {}

    def convert(self, root: _Node) -> dict:
        return {
            "version": BLOCKS_VERSION,
            "blocks": self._flow(root.children),
            "media": list(self._media.values()),
        }

    def _flow(self, nodes) -> list[dict]:
        blocks: list[dict] = []
        pending: list = []

        def flush() -> None:
            nonlocal pending
            if pending:
                blocks.extend(self._inline_blocks(pending))
                pending = []

        for node in nodes:
            if isinstance(node, str):
                pending.append(node)
                continue
            tag = node.tag
            if tag in _SKIP_TAGS or self._skipped(node):
                continue
            if tag in _HEADING_TAGS:
                flush()
                level = _HEADING_TAGS[tag]
                blocks.extend(self._heading(node, level))
                continue
            if tag == "p":
                flush()
                if self._is_title(node):
                    blocks.extend(self._heading(node, 1))
                else:
                    blocks.extend(self._inline_blocks(node.children))
                continue
            if tag in {"ul", "ol"}:
                flush()
                block = self._list(node)
                if block:
                    blocks.append(block)
                continue
            if tag == "table":
                flush()
                block = self._table(node)
                if block:
                    blocks.append(block)
                continue
            if tag == "img":
                flush()
                blocks.append(self._image(node))
                continue
            if tag in _FLOW_CONTAINERS:
                flush()
                blocks.extend(self._flow(node.children))
                continue
            if tag == "br":
                if "page-break" not in node.attr("style"):
                    pending.append("\n")
                continue
            if tag in {"hr", "colgroup", "col", "tbody", "thead", "tfoot"}:
                continue
            pending.append(node)
        flush()
        return blocks

    def _inline_blocks(self, nodes) -> list[dict]:
        """一段行内内容：文字成段，图片各自成块，保持先后次序。"""
        blocks: list[dict] = []
        runs: list[dict] = []
        for event in self._inline_events(nodes, {}):
            if event[0] == "text":
                _append_run(runs, event[1], event[2])
                continue
            normalized = _normalize_runs(runs)
            if normalized:
                blocks.append({"type": "paragraph", "runs": normalized})
            runs = []
            blocks.append(self._image(event[1]))
        normalized = _normalize_runs(runs)
        if normalized:
            blocks.append({"type": "paragraph", "runs": normalized})
        return blocks

    def _inline_events(self, nodes, marks: dict) -> list[tuple]:
        events: list[tuple] = []
        image_text = ""
        for node in nodes:
            if isinstance(node, str):
                text = _clean_text(node)
                if image_text and text.strip() == image_text:
                    image_text = ""
                    continue
                image_text = ""
                events.append(("text", text, marks))
                continue
            tag = node.tag
            if tag in _SKIP_TAGS or self._skipped(node):
                continue
            if tag == "img":
                events.append(("image", node))
                image_text = (node.attr("alt") or node.attr("title")).strip()
                continue
            if tag == "br":
                image_text = ""
                if "page-break" not in node.attr("style"):
                    events.append(("text", "\n", marks))
                continue
            image_text = ""
            child_marks = dict(marks)
            for token in node.attr("class").lower().split():
                child_marks.update(self._class_marks.get(token, {}))
            if tag in {"b", "strong"}:
                child_marks["bold"] = True
            elif tag in {"i", "em"}:
                child_marks["italic"] = True
            child_marks.update(_marks_from_declarations(_declarations(node.attr("style"))))
            if tag == "a":
                href = node.attr("href").strip()
                if href and not href.startswith("#"):
                    child_marks["href"] = href
                else:
                    child_marks.pop("href", None)
            events.extend(self._inline_events(node.children, child_marks))
        return events

    def _heading(self, node: _Node, level: int) -> list[dict]:
        blocks: list[dict] = []
        runs: list[dict] = []
        images: list[_Node] = []
        for event in self._inline_events(node.children, {}):
            if event[0] == "text":
                _append_run(runs, event[1], event[2])
            else:
                images.append(event[1])
        normalized = _normalize_runs(runs)
        if normalized:
            blocks.append({"type": "heading", "level": level, "runs": normalized})
        blocks.extend(self._image(image) for image in images)
        return blocks

    def _is_title(self, node: _Node) -> bool:
        return any(token.startswith("paragraph-title") for token in node.attr("class").lower().split())

    def _list(self, node: _Node) -> dict | None:
        items: list[dict] = []
        self._list_items(node, node.tag == "ol", 1, items)
        if not items:
            return None
        return {"type": "list", "ordered": node.tag == "ol", "items": items}

    def _list_items(self, node: _Node, ordered: bool, level: int, items: list[dict]) -> None:
        for child in node.children:
            if isinstance(child, str):
                continue
            if child.tag in {"ul", "ol"}:
                self._list_items(child, child.tag == "ol", level, items)
                continue
            if child.tag != "li":
                continue
            item_nodes = [
                n for n in child.children
                if not (isinstance(n, _Node) and n.tag in {"ul", "ol"})
            ]
            runs: list[dict] = []
            images: list[_Node] = []
            for event in self._inline_events(item_nodes, {}):
                if event[0] == "text":
                    _append_run(runs, event[1], event[2])
                else:
                    images.append(event[1])
            normalized = _normalize_runs(runs)
            if normalized:
                items.append({"level": level, "ordered": ordered, "runs": normalized})
            for image in images:
                items.append({
                    "level": level,
                    "ordered": ordered,
                    "runs": [],
                    "image": self._image(image),
                })
            for nested in child.children:
                if isinstance(nested, _Node) and nested.tag in {"ul", "ol"}:
                    self._list_items(nested, nested.tag == "ol", level + 1, items)

    def _table(self, node: _Node) -> dict | None:
        rows: list[list[dict]] = []
        occupied: set[tuple[int, int]] = set()
        columns = 0
        row_index = 0
        for child in node.children:
            if isinstance(child, str) or child.tag != "tr":
                continue
            cells: list[dict] = []
            column = 0
            for cell in child.children:
                if isinstance(cell, str) or cell.tag not in {"td", "th"}:
                    continue
                while (row_index, column) in occupied:
                    column += 1
                colspan = self._span(cell.attr("colspan"))
                rowspan = self._span(cell.attr("rowspan"))
                for r in range(row_index, row_index + rowspan):
                    for c in range(column, column + colspan):
                        occupied.add((r, c))
                cells.append({
                    "colspan": colspan,
                    "rowspan": rowspan,
                    "header": cell.tag == "th",
                    "blocks": self._flow(cell.children),
                })
                column += colspan
                columns = max(columns, column)
            rows.append(cells)
            row_index += 1
        for row, column in occupied:
            columns = max(columns, column + 1)
        if not rows:
            return None
        return {"type": "table", "columns": columns, "rows": rows}

    @staticmethod
    def _span(value: str) -> int:
        value = value.strip()
        return int(value) if value.isdigit() and int(value) > 0 else 1

    def _image(self, node: _Node) -> dict:
        block: dict = {
            "type": "image",
            "src": self._media_src(node.attr("src").strip()),
            "alt": _clean_text(node.attr("alt")).strip(),
        }
        style = _declarations(node.attr("style"))
        width = _length_px(node.attr("width")) if node.attr("width") else None
        height = _length_px(node.attr("height")) if node.attr("height") else None
        if width is None:
            width = _length_px(style.get("width", ""))
        if height is None:
            height = _length_px(style.get("height", ""))
        if width is not None:
            block["width"] = width
        if height is not None:
            block["height"] = height
        return block

    def _media_src(self, src: str) -> str:
        match = _DATA_URI.match(src)
        if not match or not match.group(2):
            return src
        mime = (match.group(1) or "application/octet-stream").lower()
        try:
            payload = base64.b64decode(match.group(3), validate=False)
        except ValueError:
            return src
        digest = hashlib.sha1(payload).hexdigest()
        ext = _EXT_BY_MIME.get(mime, mime.rsplit("/", 1)[-1] or "bin")
        path = f"docx-media/{digest}.{ext}"
        if path not in self._media:
            self._media[path] = {
                "src": path,
                "contentType": mime,
                "base64": base64.b64encode(payload).decode("ascii"),
            }
        return path

    @staticmethod
    def _skipped(node: _Node) -> bool:
        if node.tag in {"header", "footer"}:
            return True
        raw = node.attr("class").lower()
        if any(part in raw for part in _SKIP_CLASS_PARTS):
            return True
        tokens = raw.split()
        if any(token.startswith("listlabel") or token.startswith("odfliend") for token in tokens):
            return True
        style = _declarations(node.attr("style"))
        return node.tag == "div" and style.get("position") in {"absolute", "fixed"}


def html_to_blocks(html: str) -> dict:
    """把 Word 导出的 HTML 转成契约化正文块。返回 {"version", "blocks", "media"}。"""
    builder = _TreeBuilder()
    builder.feed(html)
    builder.close()
    return _Converter(_class_marks(html)).convert(builder.root)
