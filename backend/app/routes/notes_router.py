import os
import logging
from typing import List, Optional
from pydantic import BaseModel
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from app.schemas import User
from app.services.session import get_current_user_and_token
from app.controllers.notes import list_notes_controller, list_drive_notes_controller

logger = logging.getLogger(__name__)

notes_router = APIRouter(prefix="/notes", tags=["notes"])
public_notes_router = APIRouter(prefix="/notes", tags=["notes"])

# Directory where Playwright-generated PDFs are stored
_NOTES_DIR = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "app_data",
    "generated_notes",
)


@notes_router.get("", response_model=List[dict])
async def list_notes(
    auth_data: tuple[User, str] = Depends(get_current_user_and_token)
):
    """Lists notes for the authenticated user"""
    return await list_notes_controller(auth_data=auth_data)


@notes_router.get("/drive", response_model=List[dict])
async def list_drive_notes(
    auth_data: tuple[User, str] = Depends(get_current_user_and_token)
):
    """
    Lists AI notes stored in Google Drive, grouped by document folder name:
    Cloud PDF Reader Notes / <Document Name> / <note.pdf>
    """
    return await list_drive_notes_controller(auth_data=auth_data)


@public_notes_router.get("/generated/{filename}")
async def download_generated_note(
    filename: str,
):
    """
    Serves a Playwright-generated PDF notes file for download.
    The filename is returned by the pdf_notes_agent tool in the chat response.
    """
    # Basic path traversal guard
    if ".." in filename or "/" in filename or "\\" in filename:
        raise HTTPException(status_code=400, detail="Invalid filename.")

    file_path = os.path.join(_NOTES_DIR, filename)

    if not os.path.isfile(file_path):
        logger.warning("[NotesRouter] Requested generated note not found: %s", file_path)
        raise HTTPException(status_code=404, detail="Generated note PDF not found.")

    return FileResponse(
        path=file_path,
        media_type="application/pdf",
        filename=filename,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@notes_router.get("/generated", response_model=List[dict])
async def list_generated_notes(
    auth_data: tuple[User, str] = Depends(get_current_user_and_token),
):
    """
    Returns a list of all generated PDF note files available for download.
    """
    if not os.path.isdir(_NOTES_DIR):
        return []

    files = []
    for fname in sorted(os.listdir(_NOTES_DIR), reverse=True):
        if fname.endswith(".pdf"):
            fpath = os.path.join(_NOTES_DIR, fname)
            files.append({
                "filename": fname,
                "download_url": f"/api/notes/generated/{fname}",
                "size_bytes": os.path.getsize(fpath),
            })
    return files


class SaveNoteToDriveRequest(BaseModel):
    filename: str
    title: Optional[str] = None
    document_name: Optional[str] = None
    document_id: Optional[str] = None
    pdf_base64: Optional[str] = None


@notes_router.post("/save-to-drive")
async def save_note_to_drive(
    payload: SaveNoteToDriveRequest,
    auth_data: tuple[User, str] = Depends(get_current_user_and_token),
):
    """
    Saves a note PDF into Google Drive under:
    'Cloud PDF Reader Notes/<Document Name>/<filename>'
    """
    _, token = auth_data
    if not token:
        raise HTTPException(status_code=401, detail="Google Drive access token is required.")

    filename = payload.filename.strip()
    if not filename.endswith(".pdf"):
        filename = f"{filename}.pdf"

    # Get PDF bytes either from payload base64 or from local cache
    pdf_bytes = None
    if payload.pdf_base64:
        import base64
        try:
            pdf_bytes = base64.b64decode(payload.pdf_base64)
        except Exception as b64_err:
            raise HTTPException(status_code=400, detail=f"Invalid base64 PDF data: {b64_err}")
    else:
        file_path = os.path.join(_NOTES_DIR, filename)
        if os.path.isfile(file_path):
            with open(file_path, "rb") as f:
                pdf_bytes = f.read()

    if not pdf_bytes:
        raise HTTPException(status_code=404, detail="PDF content not found to upload.")

    # Determine clean document folder name
    import re
    from app.services.google_drive_service import google_drive_service

    raw_doc_name = payload.document_name
    if not raw_doc_name and payload.document_id:
        try:
            from app.configs.db.config import SessionLocal
            from app.models.document import Document
            if SessionLocal:
                with SessionLocal() as db:
                    doc = db.query(Document).filter(Document.id == payload.document_id).first()
                    if doc and doc.filename:
                        raw_doc_name = doc.filename
        except Exception:
            pass

    if raw_doc_name:
        clean_doc_name = re.sub(r'\.[^.]+$', '', raw_doc_name).strip()
        clean_doc_name = re.sub(r'[\\/:*?"<>|]', '_', clean_doc_name)
    else:
        clean_doc_name = "General Notes"

    if not clean_doc_name:
        clean_doc_name = "General Notes"

    try:
        folder_id = await google_drive_service.ensure_folder_path(
            token=token,
            folder_names=["Cloud PDF Reader Notes", clean_doc_name],
        )
        file_id = await google_drive_service.upload_pdf_file(
            token=token,
            filename=filename,
            content_type="application/pdf",
            file_bytes=pdf_bytes,
            parent_folder_id=folder_id,
        )
        meta = await google_drive_service.get_file_metadata(token=token, file_id=file_id)

        return {
            "status": "success",
            "drive_file_id": file_id,
            "drive_web_link": meta.get("webViewLink"),
            "drive_folder_name": clean_doc_name,
            "filename": filename,
            "message": f"Saved note '{filename}' to Google Drive under 'Cloud PDF Reader Notes/{clean_doc_name}/'",
        }
    except Exception as e:
        logger.error("[NotesRouter] Failed to save note to Google Drive: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed to save to Google Drive: {str(e)}")

