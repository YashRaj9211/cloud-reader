"""
PDF Notes Agent Tools
=====================
Provides the `create_pdf_note` tool that takes structured HTML from the LLM,
renders it via Playwright, saves the PDF, and returns metadata + download URL.
"""

import asyncio
import logging
from google.adk.tools import ToolContext

from app.agents.chat_agent.tools import retrieve_document_context  # reuse RAG retrieval

logger = logging.getLogger(__name__)

_DOWNLOAD_BASE_URL = "/api/notes/generated"


def create_pdf_note(
    title: str,
    html_content: str,
    summary: str,
    tool_context: ToolContext,
) -> dict:
    """Compiles the provided structured HTML notes into a downloadable PDF document.

    Args:
        title:        The title of the notes document (e.g. 'Neural Networks — Revision Notes').
        html_content: Complete semantic HTML body content (no <html>/<head> tags).
                      Must include structured sections: summary, key concepts, callouts, review questions.
        summary:      A 1-2 sentence plain-text summary of what the notes cover.

    Returns:
        dict with status, filename, download_url, title, and summary.
    """
    from app.services.pdf_generator import generate_pdf_notes

    if not title or not title.strip():
        return {"status": "error", "message": "A non-empty title is required."}

    if not html_content or len(html_content.strip()) < 100:
        return {"status": "error", "message": "html_content is too short — provide complete structured HTML notes."}

    try:
        # Run the async Playwright generator in the current event loop
        loop = asyncio.get_event_loop()
        if loop.is_running():
            # We're inside an async context (ADK runner) — schedule coroutine
            import concurrent.futures
            with concurrent.futures.ThreadPoolExecutor() as pool:
                future = pool.submit(asyncio.run, generate_pdf_notes(title=title, html_body=html_content))
                pdf_bytes, filename = future.result(timeout=60)
        else:
            pdf_bytes, filename = loop.run_until_complete(
                generate_pdf_notes(title=title, html_body=html_content)
            )

        import base64
        import re
        b64_pdf = base64.b64encode(pdf_bytes).decode("utf-8")

        # ── Group & Save note in Google Drive under: "Cloud PDF Reader Notes/<Document Name>/" ──
        drive_file_id = None
        drive_web_link = None
        drive_folder_name = None
        drive_saved = False

        access_token = tool_context.state.get("access_token")
        raw_doc_name = tool_context.state.get("document_name")
        scope_id = tool_context.state.get("scope_id")

        if not raw_doc_name and scope_id:
            try:
                from app.configs.db.config import SessionLocal
                from app.models.document import Document
                if SessionLocal:
                    with SessionLocal() as db:
                        doc = db.query(Document).filter(Document.id == scope_id).first()
                        if doc and doc.filename:
                            raw_doc_name = doc.filename
            except Exception as doc_err:
                logger.debug("[PDFNotesTool] Could not resolve doc from scope_id: %s", doc_err)

        # Clean document folder name (strip file extension and invalid chars)
        if raw_doc_name:
            clean_doc_name = re.sub(r'\.[^.]+$', '', raw_doc_name).strip()
            clean_doc_name = re.sub(r'[\\/:*?"<>|]', '_', clean_doc_name)
        else:
            clean_doc_name = "General Notes"

        if not clean_doc_name:
            clean_doc_name = "General Notes"

        if access_token:
            try:
                from app.services.google_drive_service import google_drive_service

                async def _save_to_drive():
                    # 1. Ensure folder structure: "Cloud PDF Reader Notes" -> "<clean_doc_name>"
                    folder_id = await google_drive_service.ensure_folder_path(
                        token=access_token,
                        folder_names=["Cloud PDF Reader Notes", clean_doc_name],
                    )
                    # 2. Upload the note PDF into the document's folder
                    uploaded_id = await google_drive_service.upload_pdf_file(
                        token=access_token,
                        filename=filename,
                        content_type="application/pdf",
                        file_bytes=pdf_bytes,
                        parent_folder_id=folder_id,
                    )
                    # 3. Retrieve file metadata (e.g. webViewLink)
                    meta = await google_drive_service.get_file_metadata(
                        token=access_token,
                        file_id=uploaded_id,
                    )
                    return uploaded_id, meta.get("webViewLink")

                if loop.is_running():
                    with concurrent.futures.ThreadPoolExecutor() as pool:
                        future = pool.submit(asyncio.run, _save_to_drive())
                        drive_file_id, drive_web_link = future.result(timeout=45)
                else:
                    drive_file_id, drive_web_link = loop.run_until_complete(_save_to_drive())

                drive_saved = True
                drive_folder_name = clean_doc_name
                logger.info(
                    "[PDFNotesTool] Saved note to Google Drive: '%s/%s' (id=%s)",
                    clean_doc_name,
                    filename,
                    drive_file_id,
                )
            except Exception as drive_err:
                logger.warning("[PDFNotesTool] Could not save note to Google Drive: %s", drive_err)

        # Store the in-memory PDF in session state so orchestrator forwards it directly to the frontend
        pdf_payload = {
            "title": title,
            "filename": filename,
            "data": b64_pdf,
            "size_bytes": len(pdf_bytes),
            "summary": summary,
            "drive_saved": drive_saved,
            "drive_file_id": drive_file_id,
            "drive_web_link": drive_web_link,
            "drive_folder_name": drive_folder_name,
        }
        tool_context.state["generated_pdf"] = pdf_payload

        logger.info("[PDFNotesTool] Created in-memory note '%s' -> %s (%d bytes)", title, filename, len(pdf_bytes))

        drive_msg = (
            f" and automatically saved to Google Drive under 'Cloud PDF Reader Notes/{drive_folder_name}/'"
            if drive_saved else ""
        )

        return {
            "status": "success",
            "title": title,
            "filename": filename,
            "size_bytes": len(pdf_bytes),
            "summary": summary,
            "drive_saved": drive_saved,
            "drive_file_id": drive_file_id,
            "drive_web_link": drive_web_link,
            "drive_folder_name": drive_folder_name,
            "message": (
                f"PDF notes '{title}' ({len(pdf_bytes)} bytes) have been generated in memory{drive_msg} "
                f"and attached to this message. The frontend will present an immediate download button."
            ),
        }

    except Exception as e:
        logger.error("[PDFNotesTool] PDF generation failed: %s", e, exc_info=True)
        return {
            "status": "error",
            "message": f"PDF generation failed: {str(e)}",
        }
