from typing import List
from langchain_text_splitters import MarkdownHeaderTextSplitter, RecursiveCharacterTextSplitter

MIN_CHUNK_CHARS = 200


def markdown_splitter(
    document: str,
    chunk_size: int = 1000,
    chunk_overlap: int = 150
) -> List[str]:
    """
    Splits a Markdown document into semantic, manageable text chunks.
    Uses MarkdownHeaderTextSplitter to respect document hierarchy, followed by
    RecursiveCharacterTextSplitter for sections that exceed chunk_size.
    """
    if not document or not document.strip():
        return []

    headers_to_split_on = [
        ("#", "Header 1"),
        ("##", "Header 2"),
        ("###", "Header 3"),
        ("####", "Header 4"),
    ]

    header_splitter = MarkdownHeaderTextSplitter(
        headers_to_split_on=headers_to_split_on,
        strip_headers=False,
    )

    try:
        header_docs = header_splitter.split_text(document)
    except Exception:
        header_docs = []

    recursive_splitter = RecursiveCharacterTextSplitter(
        chunk_size=chunk_size,
        chunk_overlap=chunk_overlap,
        separators=["\n\n", "\n", ". ", " ", ""],
    )

    sections = [d.page_content.strip() for d in header_docs] or [document.strip()]

    # A heading with little text under it is useless on its own ("## 3.2 Results"):
    # keep it together with the section that follows.
    merged: List[str] = []
    for section in filter(None, sections):
        if merged and len(merged[-1]) < MIN_CHUNK_CHARS and len(merged[-1]) + len(section) + 2 <= chunk_size:
            merged[-1] = f"{merged[-1]}\n\n{section}"
        else:
            merged.append(section)
    # The last section has no successor, so a short one joins its predecessor
    if len(merged) > 1 and len(merged[-1]) < MIN_CHUNK_CHARS and len(merged[-2]) + len(merged[-1]) + 2 <= chunk_size:
        tail = merged.pop()
        merged[-1] = f"{merged[-1]}\n\n{tail}"

    chunks: List[str] = []
    for section in merged:
        chunks.extend([section] if len(section) <= chunk_size else recursive_splitter.split_text(section))
    return [c.strip() for c in chunks if c.strip()]
