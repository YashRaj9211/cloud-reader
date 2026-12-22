import logging
from typing import Dict, List
import pdf_inspector

logger = logging.getLogger(__name__)

OCR_BATCH_PAGES = 20


def _ocr_pages(path_of_pdf: str, page_numbers: List[int]) -> Dict[int, str]:
    """OCRs the given 1-indexed pages in small batches. A failed batch costs only its own pages."""
    texts: Dict[int, str] = {}
    for i in range(0, len(page_numbers), OCR_BATCH_PAGES):
        batch = page_numbers[i : i + OCR_BATCH_PAGES]
        try:
            result = pdf_inspector.process_pdf_with_ocr(path_of_pdf, page_numbers=batch)
            for page in result.pages:
                text = (page.markdown or "").strip()
                if text:
                    texts[page.page_number] = text
        except Exception as e:
            logger.warning("OCR failed for pages %d-%d: %s", batch[0], batch[-1], e)
    return texts


def pdf_parser(path_of_pdf: str) -> str:
    """
    Parses a PDF into Markdown text with explicit page markers (<!-- PAGE: N -->).
    Pages without a text layer are OCR'd individually, so mixed PDFs lose nothing.
    """
    # 1. Prefer per-page extraction for page-number tracking
    try:
        pages = pdf_inspector.extract_pages_markdown(path_of_pdf).pages
        texts = {p.page + 1: (p.markdown or "").strip() for p in pages}
        without_text = [number for number, text in texts.items() if not text]
        if without_text:
            texts.update(_ocr_pages(path_of_pdf, without_text))
        blocks = [f"<!-- PAGE: {n} -->\n\n{texts[n]}" for n in sorted(texts) if texts[n]]
        if blocks:
            return "\n\n".join(blocks)
    except Exception as e:
        logger.warning("Per-page extraction failed, falling back to whole-document parsing: %s", e)

    # 2. Fallback to full document process_pdf
    try:
        res = pdf_inspector.process_pdf(path_of_pdf)
        md = getattr(res, "markdown", None)
        if isinstance(md, str) and md.strip():
            return md.strip()
    except Exception as e:
        logger.debug("process_pdf fallback: %s", e)

    # 3. Fallback to process_pdf_with_ocr if scanned
    try:
        res_ocr = pdf_inspector.process_pdf_with_ocr(path_of_pdf)
        md_ocr = getattr(res_ocr, "markdown", None)
        if isinstance(md_ocr, str) and md_ocr.strip():
            return md_ocr.strip()
    except Exception as e:
        logger.debug("process_pdf_with_ocr fallback: %s", e)

    # 4. Fallback to raw text extraction
    try:
        text = pdf_inspector.extract_text(path_of_pdf)
        if isinstance(text, str) and text.strip():
            return text.strip()
    except Exception as e:
        logger.debug("extract_text fallback: %s", e)

    # ponytail: Return empty string on unextractable PDFs; caller handles fallback placeholder.
    # Ceiling: Basic text/OCR only.
    # Upgrade path: Integrate multimodal vision model for rich diagram/figure understanding.
    return ""


def get_pdf_page_count(path_of_pdf: str) -> int:
    """Returns the total number of pages in a PDF file."""
    try:
        cls = pdf_inspector.classify_pdf(path_of_pdf)
        return max(cls.page_count, 1)
    except Exception:
        return 1
