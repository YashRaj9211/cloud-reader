from typing import List, Dict, Any
from app.schemas import User
from app.controllers.books import handle_controller_error
from app.services.google_drive_service import google_drive_service


async def list_notes_controller(auth_data: tuple[User, str]) -> List[dict]:
    """Returns notes for the current authenticated user"""
    user, _ = auth_data
    return []


async def list_drive_notes_controller(auth_data: tuple[User, str]) -> List[Dict[str, Any]]:
    """
    Returns AI-generated note PDFs stored in Google Drive,
    organized by document folder name under 'Cloud PDF Reader Notes/<Document Name>/<notes.pdf>'.
    """
    _, token = auth_data
    if not token:
        return []
    try:
        return await google_drive_service.list_drive_notes_by_document(token)
    except Exception as e:
        raise handle_controller_error(e, "Failed to load notes from Google Drive")

