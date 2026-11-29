"""生成 docx 正文块契约的固定 Word 样本。

用法（仓库自带的 python-docx 运行时）：
    python make_sample_docx.py

产物：同目录 sample.docx。样本覆盖：
- 标题 1/2/3、正文段落、行内粗体/斜体/粗斜体/链接、段内换行
- 无序列表（含二级）、有序列表
- 图片（带替代文本）
- 四列表格，含横向合并与纵向合并
- 页眉（含页码字段）、页脚（含页码字段）
- 文本框、艺术字、OMML 公式、目录字段（TOC）
- 分页符
这些「应被丢弃」的元素用来钉住解析器的排除面。
"""

from datetime import datetime
from pathlib import Path

from docx import Document
from docx.enum.text import WD_BREAK
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.shared import Inches, Pt


FIXED_TIME = datetime(2026, 11, 28, 9, 0, 0)
HERE = Path(__file__).resolve().parent


def add_hyperlink(paragraph, url: str, text: str) -> None:
    part = paragraph.part
    r_id = part.relate_to(url, RT.HYPERLINK, is_external=True)
    hyperlink = OxmlElement("w:hyperlink")
    hyperlink.set(qn("r:id"), r_id)
    run = OxmlElement("w:r")
    rpr = OxmlElement("w:rPr")
    color = OxmlElement("w:color")
    color.set(qn("w:val"), "0563C1")
    underline = OxmlElement("w:u")
    underline.set(qn("w:val"), "single")
    rpr.append(color)
    rpr.append(underline)
    run.append(rpr)
    t = OxmlElement("w:t")
    t.set(qn("xml:space"), "preserve")
    t.text = text
    run.append(t)
    hyperlink.append(run)
    paragraph._p.append(hyperlink)


def add_page_field(paragraph) -> None:
    fld = OxmlElement("w:fldSimple")
    fld.set(qn("w:instr"), " PAGE ")
    run = OxmlElement("w:r")
    t = OxmlElement("w:t")
    t.text = "1"
    run.append(t)
    fld.append(run)
    paragraph._p.append(fld)


def add_toc_begin(paragraph) -> None:
    begin = OxmlElement("w:r")
    fld_char = OxmlElement("w:fldChar")
    fld_char.set(qn("w:fldCharType"), "begin")
    begin.append(fld_char)
    instr = OxmlElement("w:r")
    instr_text = OxmlElement("w:instrText")
    instr_text.set(qn("xml:space"), "preserve")
    instr_text.text = ' TOC \\o "1-3" \\h \\z \\u '
    instr.append(instr_text)
    separate = OxmlElement("w:r")
    sep_char = OxmlElement("w:fldChar")
    sep_char.set(qn("w:fldCharType"), "separate")
    separate.append(sep_char)
    for node in (begin, instr, separate):
        paragraph._p.append(node)


def add_toc_end(paragraph) -> None:
    end = OxmlElement("w:r")
    end_char = OxmlElement("w:fldChar")
    end_char.set(qn("w:fldCharType"), "end")
    end.append(end_char)
    paragraph._p.append(end)


def set_paragraph_style(paragraph, style_id: str) -> None:
    ppr = OxmlElement("w:pPr")
    pr_style = OxmlElement("w:pStyle")
    pr_style.set(qn("w:val"), style_id)
    ppr.append(pr_style)
    paragraph._p.insert(0, ppr)


def add_formula(paragraph) -> None:
    omath = parse_xml(
        '<m:oMath %s>'
        "<m:r><m:t>R</m:t></m:r>"
        "<m:r><m:t>=</m:t></m:r>"
        "<m:r><m:t>U</m:t></m:r>"
        "<m:r><m:t>/</m:t></m:r>"
        "<m:r><m:t>I</m:t></m:r>"
        "</m:oMath>" % nsdecls("m")
    )
    paragraph._p.append(omath)


def add_shape(paragraph, prst: str, text: str) -> None:
    xml = (
        '<w:r %s xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">'
        "<w:drawing>"
        '<wp:inline distT="0" distB="0" distL="0" distR="0">'
        '<wp:extent cx="3200400" cy="800100"/>'
        '<wp:docPr id="9001" name="形状 %s"/>'
        "<a:graphic>"
        '<a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">'
        "<wps:wsp><wps:cNvSpPr txBox=\"1\"/>"
        '<wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="3200400" cy="800100"/></a:xfrm>'
        '<a:prstGeom prst="%s"><a:avLst/></a:prstGeom></wps:spPr>'
        "<wps:txbx><w:txbxContent><w:p><w:r><w:t>%s</w:t></w:r></w:p></w:txbxContent></wps:txbx>"
        "<wps:bodyPr/></wps:wsp>"
        "</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>"
    ) % (nsdecls("w", "wp", "a"), prst, prst, text)
    paragraph._p.append(parse_xml(xml))


def make_diagram_image() -> Path:
    from PIL import Image, ImageDraw

    path = HERE / "_sample-image.png"
    img = Image.new("RGB", (640, 360), "white")
    draw = ImageDraw.Draw(img)
    draw.rectangle([20, 20, 620, 340], outline="#333333", width=4)
    draw.rectangle([60, 200, 240, 300], fill="#c8d8e8", outline="#333333", width=3)
    draw.rectangle([320, 150, 560, 300], fill="#f2d5a0", outline="#333333", width=3)
    draw.line([240, 250, 320, 230], fill="#c0392b", width=8)
    draw.polygon([(320, 230), (300, 220), (300, 240)], fill="#c0392b")
    img.save(path)
    return path


def build() -> None:
    doc = Document()
    doc.core_properties.created = FIXED_TIME
    doc.core_properties.modified = FIXED_TIME
    doc.core_properties.last_modified_by = "fixture"

    section = doc.sections[0]
    header_p = section.header.paragraphs[0]
    header_p.text = "叉车维修培训 · 内部资料"
    header_p.add_run("  第 ")
    add_page_field(header_p)
    header_p.add_run(" 页")
    footer_p = section.footer.paragraphs[0]
    footer_p.text = "本样本仅用于解析契约测试 —— 第 "
    add_page_field(footer_p)
    footer_p.add_run(" 页")

    doc.add_paragraph("叉车维修培训 · Word 正文解析样本", style="Title")

    doc.add_heading("一、培训要求", level=1)
    p = doc.add_paragraph()
    p.add_run("本样本用于锁定文档解析契约。请把")
    p.add_run("粗体").bold = True
    p.add_run("、")
    p.add_run("斜体").italic = True
    p.add_run("、")
    run = p.add_run("粗斜体")
    run.bold = True
    run.italic = True
    p.add_run("与")
    add_hyperlink(p, "https://example.com/training", "官网链接")
    p.add_run("都解析出来。第一行末尾有换行。")
    p.add_run().add_break()
    p.add_run("第二行继续，行内文字应可连续读。")

    doc.add_heading("（一）安全须知", level=2)
    doc.add_paragraph("作业前检查制动与转向", style="List Bullet")
    doc.add_paragraph("佩戴安全帽与反光背心", style="List Bullet")
    doc.add_paragraph("夜间作业须开启警示灯", style="List Bullet 2")
    doc.add_paragraph("禁止单人搬运超重件", style="List Bullet 2")
    doc.add_paragraph("断电挂牌", style="List Number")
    doc.add_paragraph("支撑货叉", style="List Number")
    doc.add_paragraph("复核液压系统", style="List Number")

    doc.add_heading("（二）图示与表格", level=2)
    doc.add_heading("1. 接管位置", level=3)
    doc.add_paragraph("接管位置见下图，红框为液压接口。")
    picture_path = make_diagram_image()
    doc.add_picture(str(picture_path), width=Inches(3.2))
    inline_shapes = doc.inline_shapes
    doc_pr = inline_shapes[-1]._inline.docPr
    doc_pr.set("descr", "接管位置示意图")
    doc_pr.set("title", "接管位置")

    table = doc.add_table(rows=3, cols=4)
    table.style = "Table Grid"
    table.cell(1, 0).merge(table.cell(2, 0))
    table.cell(2, 2).merge(table.cell(2, 3))
    header_cells = ["序号", "工具", "数量", "备注"]
    for idx, text in enumerate(header_cells):
        cell = table.cell(0, idx)
        cell.text = ""
        cell.paragraphs[0].add_run(text).bold = True
    values = {
        (1, 0): "1",
        (1, 1): "液压扳手",
        (1, 2): "2",
        (1, 3): "常用",
        (2, 1): "千斤顶",
        (2, 2): "合计 3 件",
    }
    for (row, col), text in values.items():
        cell = table.cell(row, col)
        cell.text = ""
        cell.paragraphs[0].add_run(text)

    doc.add_paragraph("下面这些元素只存在于 Word 版式里，不应进入正文块：")
    box_p = doc.add_paragraph()
    box_p.add_run("文本框前：")
    add_shape(box_p, "rect", "文本框内容：本段来自文本框，不应出现在正文块中。")
    art_p = doc.add_paragraph()
    art_p.add_run("艺术字前：")
    add_shape(art_p, "textArchUp", "艺术字样本")
    math_p = doc.add_paragraph()
    math_p.add_run("公式前：")
    add_formula(math_p)
    math_p.add_run("公式后。")
    # Word 的目录是 TOC 字段 + 缓存的条目段落（样式 TOC1/TOC2），
    # LibreOffice 导出 HTML 时落成 class="paragraph-Contents_20_N"。
    toc_p = doc.add_paragraph()
    add_toc_begin(toc_p)
    for toc_text, toc_style in (("一、培训要求\t1", "TOC1"), ("目录项（应被丢弃）\t1", "TOC2")):
        entry = doc.add_paragraph()
        set_paragraph_style(entry, toc_style)
        entry.add_run(toc_text)
    add_toc_end(entry)

    doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
    doc.add_heading("二、附录", level=1)
    doc.add_paragraph("分页之后的内容仍应连续解析。")

    doc.save(HERE / "sample.docx")
    picture_path.unlink(missing_ok=True)
    print("wrote", HERE / "sample.docx")


if __name__ == "__main__":
    build()
