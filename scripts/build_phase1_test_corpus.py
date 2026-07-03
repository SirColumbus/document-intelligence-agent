from __future__ import annotations

import hashlib
import json
import re
import sys
import zipfile
from pathlib import Path

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Inches, Pt
from PIL import Image, ImageDraw, ImageFont, ImageOps
from pypdf import PdfReader
from reportlab.lib.pagesizes import LETTER
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.pdfgen import canvas
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer


ROOT = Path(__file__).resolve().parents[1]
SOURCE_DIR = ROOT / "docs" / "test-corpus" / "phase1" / "source"
DOCX_DIR = ROOT / "docs" / "test-corpus" / "phase1" / "docx"
PDF_DIR = ROOT / "docs" / "test-corpus" / "phase1" / "pdf"
SCAN_DIR = ROOT / "docs" / "test-corpus" / "phase1" / "scanned-pdf"
MANIFEST_PATH = ROOT / "docs" / "test-corpus" / "phase1" / "safety-manifest.json"


def slug_to_docx_name(source_name: str) -> str:
    return source_name.replace(".md", ".docx")


def slug_to_pdf_name(source_name: str) -> str:
    return source_name.replace(".md", ".pdf")


def escape_pdf_text(value: str) -> str:
    return (
        value.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )


def get_source_lines(source_path: Path) -> list[str]:
    lines = source_path.read_text(encoding="utf-8").splitlines()
    if not source_path.name.startswith("10-large-document-near-limit"):
        return lines

    generated = list(lines)
    for index in range(1, 171):
        generated.extend(
            [
                "",
                f"## Appendix {index}: Operating Covenant Evidence Pack",
                f"Appendix {index} repeats structured covenant material for retrieval-depth testing. The governing law remains New York, the change-of-control threshold remains forty percent, and assignment still requires lender consent.",
                f"Schedule item {index}.1: Borrower must deliver monthly liquidity reports, variance explanations, and covenant certificates within fifteen days after month end.",
                f"Schedule item {index}.2: Cross-default testing references Indebtedness in excess of $750,000 and acceleration rights under third-party debt instruments.",
                f"Schedule item {index}.3: Voluntary prepayments in the first twelve months require a two percent premium, while later prepayments are permitted without premium.",
                f"Schedule item {index}.4: Indemnification claims are capped at $10,000,000 except for fraud, willful misconduct, and breach of confidentiality.",
            ]
        )
    return generated


def add_paragraph(document: Document, line: str) -> None:
    stripped = line.strip()
    if not stripped:
        return

    if stripped.startswith("# "):
        paragraph = document.add_paragraph()
        paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
        run = paragraph.add_run(stripped[2:])
        run.bold = True
        run.font.name = "Arial"
        run.font.size = Pt(18)
        return

    if stripped.startswith("## "):
        paragraph = document.add_paragraph()
        paragraph.style = "Heading 1"
        paragraph.add_run(stripped[3:])
        return

    if stripped.startswith("|"):
        paragraph = document.add_paragraph()
        run = paragraph.add_run(re.sub(r"\s*\|\s*", " | ", stripped.strip("| ")))
        run.font.name = "Arial"
        run.font.size = Pt(9)
        return

    if stripped.startswith("- "):
        paragraph = document.add_paragraph(style="List Bullet")
        paragraph.add_run(stripped[2:])
        return

    paragraph = document.add_paragraph()
    paragraph.paragraph_format.space_after = Pt(6)
    run = paragraph.add_run(stripped)
    run.font.name = "Arial"
    run.font.size = Pt(10.5)


def build_docx(source_path: Path, output_path: Path) -> None:
    document = Document()
    section = document.sections[0]
    section.top_margin = Inches(0.8)
    section.bottom_margin = Inches(0.8)
    section.left_margin = Inches(0.85)
    section.right_margin = Inches(0.85)

    styles = document.styles
    styles["Normal"].font.name = "Arial"
    styles["Normal"].font.size = Pt(10.5)
    styles["Heading 1"].font.name = "Arial"
    styles["Heading 1"].font.size = Pt(13)
    styles["Heading 1"].font.bold = True

    for line in get_source_lines(source_path):
        add_paragraph(document, line)

    document.core_properties.author = "Document Intelligence Agent synthetic test corpus"
    document.core_properties.comments = "Synthetic local test document. No macros, external links, or embedded binaries."
    document.save(output_path)


def build_pdf(source_path: Path, output_path: Path) -> None:
    styles = getSampleStyleSheet()
    body = ParagraphStyle(
        "CorpusBody",
        parent=styles["BodyText"],
        fontName="Helvetica",
        fontSize=9.5,
        leading=13,
        spaceAfter=6,
    )
    title = ParagraphStyle(
        "CorpusTitle",
        parent=styles["Title"],
        fontName="Helvetica-Bold",
        fontSize=16,
        leading=20,
        alignment=1,
        spaceAfter=12,
    )
    heading = ParagraphStyle(
        "CorpusHeading",
        parent=styles["Heading1"],
        fontName="Helvetica-Bold",
        fontSize=12,
        leading=15,
        spaceBefore=10,
        spaceAfter=6,
    )
    mono = ParagraphStyle(
        "CorpusMono",
        parent=body,
        fontName="Courier",
        fontSize=8,
        leading=10,
        leftIndent=12,
    )

    story = []
    for line in get_source_lines(source_path):
        stripped = line.strip()
        if not stripped:
            story.append(Spacer(1, 4))
            continue
        if stripped.startswith("# "):
            story.append(Paragraph(escape_pdf_text(stripped[2:]), title))
            continue
        if stripped.startswith("## "):
            story.append(Paragraph(escape_pdf_text(stripped[3:]), heading))
            continue
        if stripped.startswith("|"):
            story.append(Paragraph(escape_pdf_text(re.sub(r"\s*\|\s*", " | ", stripped.strip("| "))), mono))
            continue
        if stripped.startswith("- "):
            story.append(Paragraph(f"- {escape_pdf_text(stripped[2:])}", body))
            continue
        story.append(Paragraph(escape_pdf_text(stripped), body))

    document = SimpleDocTemplate(
        str(output_path),
        pagesize=LETTER,
        rightMargin=0.75 * inch,
        leftMargin=0.75 * inch,
        topMargin=0.75 * inch,
        bottomMargin=0.75 * inch,
        title=source_path.stem,
        author="Document Intelligence Agent synthetic test corpus",
    )
    document.build(story)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def inspect_docx(path: Path) -> dict[str, object]:
    macro_entries: list[str] = []
    external_relationships: list[str] = []
    embedded_entries: list[str] = []

    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        for name in names:
            lowered = name.lower()
            if "vbaproject" in lowered or lowered.endswith(".bin") or lowered.endswith(".exe") or lowered.endswith(".dll"):
                macro_entries.append(name)
            if lowered.startswith("word/embeddings/") or lowered.startswith("word/activeX/".lower()):
                embedded_entries.append(name)
            if lowered.endswith(".rels"):
                text = archive.read(name).decode("utf-8", errors="ignore")
                if 'TargetMode="External"' in text:
                    external_relationships.append(name)

    return {
        "file": str(path.relative_to(ROOT)),
        "format": "docx",
        "sha256": sha256_file(path),
        "macroEntries": macro_entries,
        "externalRelationships": external_relationships,
        "embeddedEntries": embedded_entries,
        "safe": not macro_entries and not external_relationships and not embedded_entries,
    }


def inspect_pdf(path: Path) -> dict[str, object]:
    reader = PdfReader(str(path))
    active_markers: list[str] = []
    catalog = reader.trailer.get("/Root", {})
    catalog_keys = set(catalog.keys()) if hasattr(catalog, "keys") else set()
    for marker in ["/OpenAction", "/AA", "/Names", "/AcroForm"]:
        if marker in catalog_keys:
            active_markers.append(marker)
    for page_index, page in enumerate(reader.pages, start=1):
        page_keys = set(page.keys())
        for marker in ["/AA", "/Annots", "/RichMedia", "/XFA"]:
            if marker in page_keys:
                active_markers.append(f"page:{page_index}:{marker}")
    return {
        "file": str(path.relative_to(ROOT)),
        "format": "pdf",
        "sha256": sha256_file(path),
        "activeContentMarkers": active_markers,
        "safe": not active_markers,
    }


def wrap_text(text: str, width: int) -> list[str]:
    words = text.split()
    lines: list[str] = []
    current: list[str] = []
    for word in words:
        candidate = " ".join([*current, word])
        if len(candidate) > width and current:
            lines.append(" ".join(current))
            current = [word]
        else:
            current.append(word)
    if current:
        lines.append(" ".join(current))
    return lines


def source_to_scan_pages(source_path: Path, *, bad_quality: bool) -> list[Image.Image]:
    page_width, page_height = 1700, 2200
    margin_x, margin_y = 130, 120
    line_height = 44 if not bad_quality else 40
    font_path = "/System/Library/Fonts/Supplemental/Arial.ttf"
    font = ImageFont.truetype(font_path, 30 if not bad_quality else 25)
    lines: list[str] = []
    for source_line in get_source_lines(source_path):
      stripped = source_line.strip()
      if not stripped:
          lines.append("")
      elif stripped.startswith("# "):
          lines.extend(wrap_text(stripped[2:].upper(), 54))
          lines.append("")
      elif stripped.startswith("## "):
          lines.append("")
          lines.extend(wrap_text(stripped[3:], 58))
      else:
          lines.extend(wrap_text(stripped, 68 if not bad_quality else 74))

    max_lines = (page_height - (2 * margin_y)) // line_height
    pages: list[Image.Image] = []
    for start in range(0, len(lines), max_lines):
        background = 238 if bad_quality else 255
        ink = 118 if bad_quality else 20
        image = Image.new("RGB", (page_width, page_height), (background, background, background))
        draw = ImageDraw.Draw(image)
        for offset, line in enumerate(lines[start:start + max_lines]):
            y = margin_y + offset * line_height
            draw.text((margin_x, y), line, fill=(ink, ink, ink), font=font)

        if bad_quality:
            draw.rectangle((1050, 180, 1510, 310), outline=(145, 145, 145), width=6)
            draw.text((1090, 230), "RECEIVED - LOW CONTRAST COPY", fill=(150, 150, 150), font=font)
            draw.line((130, 1840, 820, 1940), fill=(135, 135, 135), width=4)
            image = image.rotate(1.8, expand=True, fillcolor=(238, 238, 238))
            image = ImageOps.autocontrast(image, cutoff=2)

        pages.append(image)
    return pages


def build_scan_pdf(source_path: Path, output_path: Path, *, bad_quality: bool) -> None:
    pages = source_to_scan_pages(source_path, bad_quality=bad_quality)
    pdf = canvas.Canvas(str(output_path), pagesize=LETTER)
    for index, image in enumerate(pages):
        temp_image = output_path.with_suffix(f".page-{index + 1}.jpg")
        image.save(temp_image, quality=85 if bad_quality else 92)
        pdf.drawImage(str(temp_image), 0, 0, width=LETTER[0], height=LETTER[1])
        pdf.showPage()
        temp_image.unlink()
    pdf.save()


def main() -> int:
    DOCX_DIR.mkdir(parents=True, exist_ok=True)
    PDF_DIR.mkdir(parents=True, exist_ok=True)
    SCAN_DIR.mkdir(parents=True, exist_ok=True)
    records = []

    for source_path in sorted(SOURCE_DIR.glob("*.md")):
        docx_path = DOCX_DIR / slug_to_docx_name(source_path.name)
        pdf_path = PDF_DIR / slug_to_pdf_name(source_path.name)
        build_docx(source_path, docx_path)
        build_pdf(source_path, pdf_path)
        records.append(inspect_docx(docx_path))
        records.append(inspect_pdf(pdf_path))

    scanned_contract = SCAN_DIR / "05-scanned-clean-contract-ocr.pdf"
    bad_scan = SCAN_DIR / "06-bad-quality-scan-ocr-risk.pdf"
    build_scan_pdf(SOURCE_DIR / "01-clean-services-agreement.md", scanned_contract, bad_quality=False)
    build_scan_pdf(SOURCE_DIR / "06-bad-quality-scan-source.md", bad_scan, bad_quality=True)
    records.append(inspect_pdf(scanned_contract))
    records.append(inspect_pdf(bad_scan))

    manifest = {
        "generatedBy": "scripts/build_phase1_test_corpus.py",
        "safetyPolicy": "Synthetic DOCX only; no macros, external relationships, embedded binaries, executable entries, or downloaded content.",
        "documents": records,
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    unsafe = [record for record in records if not record["safe"]]
    if unsafe:
        print(json.dumps({"status": "failed", "unsafe": unsafe}, indent=2), file=sys.stderr)
        return 1

    print(json.dumps({"status": "passed", "documents": len(records), "manifest": str(MANIFEST_PATH)}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
