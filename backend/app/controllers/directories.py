import asyncio
from typing import Optional, List
from app.schemas import Book, User
from app.schema.folder import FolderCreate, FolderUpdate, FolderResponse, FolderDetailResponse
from app.services.google_drive_service import google_drive_service
from app.services.library_service import build_books, build_folders
from app.controllers.books import handle_controller_error


async def list_directories_controller(
    parent_id: Optional[str],
    auth_data: tuple[User, str],
) -> List[FolderResponse]:
    """
    Lists Google Drive directories. If parent_id is specified, lists subdirectories.
    """
    _, token = auth_data
    try:
        folders, pdfs = await asyncio.gather(
            google_drive_service.list_folders(token),
            google_drive_service.list_pdf_files(token),
        )
        return build_folders(folders, pdfs, parent_id)
    except Exception as e:
        raise handle_controller_error(e, "Failed to list directories")


async def get_directory_controller(
    directory_id: str,
    auth_data: tuple[User, str],
) -> FolderDetailResponse:
    """
    Gets metadata, subdirectories, and contained books for a specific directory.
    """
    _, token = auth_data
    try:
        folder_info, subfolders_raw, books_raw, (_, sync_data) = await asyncio.gather(
            google_drive_service.get_folder(token, directory_id),
            google_drive_service.list_folders(token, parent_id=directory_id),
            google_drive_service.list_pdf_files(token, folder_id=directory_id),
            google_drive_service.find_or_create_sync_file(token),
        )

        # Parse subdirectories
        subdirectories: List[FolderResponse] = []
        for sf in subfolders_raw:
            subdirectories.append(
                FolderResponse(
                    id=sf.get("id"),
                    name=sf.get("name", "Untitled Folder"),
                    parent_folder_id=directory_id,
                    created_time=sf.get("createdTime"),
                    modified_time=sf.get("modifiedTime"),
                )
            )

        books = build_books(books_raw, sync_data, {directory_id})

        parents = folder_info.get("parents", [])
        parent_folder_id = parents[0] if parents else None

        return FolderDetailResponse(
            id=folder_info.get("id", directory_id),
            name=folder_info.get("name", "Untitled Folder"),
            parent_folder_id=parent_folder_id,
            created_time=folder_info.get("createdTime"),
            modified_time=folder_info.get("modifiedTime"),
            subdirectories=subdirectories,
            books=books,
        )
    except Exception as e:
        raise handle_controller_error(e, "Failed to fetch directory details")


async def get_directory_books_controller(
    directory_id: str,
    auth_data: tuple[User, str],
) -> List[Book]:
    """
    Fetches all books residing inside a specific directory with sync progress.
    """
    _, token = auth_data
    try:
        books_raw, (_, sync_data) = await asyncio.gather(
            google_drive_service.list_pdf_files(token, folder_id=directory_id),
            google_drive_service.find_or_create_sync_file(token),
        )
        return build_books(books_raw, sync_data, {directory_id})
    except Exception as e:
        raise handle_controller_error(e, "Failed to fetch books in directory")


async def create_directory_controller(
    payload: FolderCreate,
    auth_data: tuple[User, str],
) -> FolderResponse:
    """
    Creates a new directory/folder in Google Drive.
    """
    _, token = auth_data
    try:
        created = await google_drive_service.create_folder(
            token=token,
            name=payload.name,
            parent_folder_id=payload.parent_folder_id,
        )
        parents = created.get("parents", [])
        parent_id = parents[0] if parents else payload.parent_folder_id

        return FolderResponse(
            id=created.get("id"),
            name=created.get("name", payload.name),
            parent_folder_id=parent_id,
            created_time=created.get("createdTime"),
            modified_time=created.get("modifiedTime"),
            book_count=0,
        )
    except Exception as e:
        raise handle_controller_error(e, "Failed to create directory")


async def update_directory_controller(
    directory_id: str,
    payload: FolderUpdate,
    auth_data: tuple[User, str],
) -> FolderResponse:
    """
    Renames or moves a directory in Google Drive.
    """
    _, token = auth_data
    try:
        updated = await google_drive_service.update_folder(
            token=token,
            folder_id=directory_id,
            name=payload.name,
            parent_folder_id=payload.parent_folder_id,
        )
        parents = updated.get("parents", [])
        parent_id = parents[0] if parents else payload.parent_folder_id

        return FolderResponse(
            id=updated.get("id", directory_id),
            name=updated.get("name", payload.name or ""),
            parent_folder_id=parent_id,
            created_time=updated.get("createdTime"),
            modified_time=updated.get("modifiedTime"),
        )
    except Exception as e:
        raise handle_controller_error(e, "Failed to update directory")


async def delete_directory_controller(
    directory_id: str,
    auth_data: tuple[User, str],
) -> dict:
    """
    Deletes a directory from Google Drive.
    """
    _, token = auth_data
    try:
        await google_drive_service.delete_folder(token, directory_id)
        return {"message": "Directory deleted successfully", "id": directory_id}
    except Exception as e:
        raise handle_controller_error(e, "Failed to delete directory")


async def add_book_to_directory_controller(
    directory_id: str,
    book_id: str,
    auth_data: tuple[User, str],
) -> dict:
    """
    Moves an existing book into a target directory.
    """
    _, token = auth_data
    try:
        result = await google_drive_service.move_file_to_folder(
            token=token,
            file_id=book_id,
            target_folder_id=directory_id,
        )
        return {
            "message": "Book moved to directory successfully",
            "directory_id": directory_id,
            "book_id": book_id,
            "file": result,
        }
    except Exception as e:
        raise handle_controller_error(e, "Failed to move book to directory")


async def remove_book_from_directory_controller(
    directory_id: str,
    book_id: str,
    auth_data: tuple[User, str],
) -> dict:
    """
    Removes a book from a directory.
    """
    _, token = auth_data
    try:
        result = await google_drive_service.remove_file_from_folder(
            token=token,
            file_id=book_id,
            folder_id=directory_id,
        )
        return {
            "message": "Book removed from directory successfully",
            "directory_id": directory_id,
            "book_id": book_id,
            "file": result,
        }
    except Exception as e:
        raise handle_controller_error(e, "Failed to remove book from directory")
