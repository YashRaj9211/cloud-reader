import asyncio
import json
import logging
import urllib.parse
from contextlib import asynccontextmanager
from typing import Callable, Optional, List, Dict, Any, Tuple
import httpx
from app.schemas import SyncData, BookProgress, Book


DRIVE_HTTP_TIMEOUT = httpx.Timeout(connect=15.0, read=120.0, write=60.0, pool=15.0)


logger = logging.getLogger(__name__)

FOLDER_MIME = "application/vnd.google-apps.folder"
NOTES_ROOT_NAME = "Cloud PDF Reader Notes"
PDF_FIELDS = "id,name,size,md5Checksum,createdTime,modifiedTime,parents"
FOLDER_FIELDS = "id,name,parents,createdTime,modifiedTime"


class GoogleDriveError(Exception):
    """A Google Drive request failed. status_code is Drive's HTTP status."""

    def __init__(self, message: str, status_code: Optional[int] = None):
        super().__init__(message)
        self.status_code = status_code


class GoogleDriveAuthError(GoogleDriveError):
    """Raised when Google Drive API responds with 401 Unauthorized."""

    def __init__(self, message: str):
        super().__init__(message, 401)


def check_drive_response(resp: httpx.Response, action_desc: str) -> None:
    if resp.status_code == 401:
        raise GoogleDriveAuthError(f"Google Drive authentication failed (401): {resp.text}")
    if resp.status_code not in (200, 201, 204):
        raise GoogleDriveError(f"{action_desc}: {resp.text}", resp.status_code)


_shared_client: Optional[httpx.AsyncClient] = None
_shared_client_loop: Optional[asyncio.AbstractEventLoop] = None


@asynccontextmanager
async def _drive_client():
    """Yields one pooled client per event loop, so calls reuse TLS connections."""
    global _shared_client, _shared_client_loop
    loop = asyncio.get_running_loop()
    if _shared_client is None or _shared_client.is_closed or _shared_client_loop is not loop:
        _shared_client = httpx.AsyncClient(timeout=DRIVE_HTTP_TIMEOUT)
        _shared_client_loop = loop
    yield _shared_client


async def close_drive_client() -> None:
    global _shared_client
    if _shared_client is not None:
        await _shared_client.aclose()
        _shared_client = None


# Serialises read-modify-write cycles on one user's sync file (within this process).
_sync_locks: Dict[str, asyncio.Lock] = {}


def _parse_sync_json(raw: Dict[str, Any]) -> SyncData:
    """Validates entries one by one: a single malformed book must not hide the others."""
    books: Dict[str, BookProgress] = {}
    for book_id, progress in (raw.get("books") or {}).items():
        try:
            books[book_id] = BookProgress(**progress)
        except Exception as e:
            logger.warning("Ignoring malformed sync entry for book %s: %s", book_id, e)
    return SyncData(books=books)


def collect_notes_folder_ids(folders: List[Dict[str, Any]]) -> set[str]:
    """IDs of the AI notes root folder(s) and their direct children, from a full folder list."""
    roots = {f["id"] for f in folders if f.get("name") == NOTES_ROOT_NAME}
    children = {f["id"] for f in folders if roots.intersection(f.get("parents") or [])}
    return roots | children


class GoogleDriveService:
    @staticmethod
    async def _list_files(token: str, query: str, fields: str, order_by: Optional[str] = None) -> List[Dict[str, Any]]:
        """Runs a Drive files.list query and follows nextPageToken to the end."""
        params: Dict[str, Any] = {
            "q": query,
            "fields": f"nextPageToken,files({fields})",
            "pageSize": 1000,
        }
        if order_by:
            params["orderBy"] = order_by
        files: List[Dict[str, Any]] = []
        async with _drive_client() as client:
            while True:
                resp = await client.get(
                    "https://www.googleapis.com/drive/v3/files",
                    params=params,
                    headers={"Authorization": f"Bearer {token}"},
                )
                check_drive_response(resp, "Failed to list Google Drive files")
                data = resp.json()
                files.extend(data.get("files", []))
                if not data.get("nextPageToken"):
                    return files
                params["pageToken"] = data["nextPageToken"]

    @staticmethod
    async def find_sync_file(token: str) -> Optional[str]:
        # Errors propagate: treating them as "no file" would create a second, empty sync file.
        files = await GoogleDriveService._list_files(
            token, "name = 'cloud_pdf_reader_sync.json' and trashed = false", "id", "createdTime"
        )
        return files[0]["id"] if files else None

    @staticmethod
    async def _download_sync_json(token: str, file_id: str) -> Dict[str, Any]:
        url = f"https://www.googleapis.com/drive/v3/files/{file_id}?alt=media"
        async with _drive_client() as client:
            resp = await client.get(url, headers={"Authorization": f"Bearer {token}"})
        check_drive_response(resp, "Failed to download sync metadata")
        if not resp.content.strip():
            return {}
        try:
            data = resp.json()
        except ValueError as e:
            raise GoogleDriveError(f"cloud_pdf_reader_sync.json is not valid JSON: {e}")
        if not isinstance(data, dict):
            raise GoogleDriveError("cloud_pdf_reader_sync.json does not contain a JSON object")
        return data

    @staticmethod
    async def download_sync_data(token: str, file_id: str) -> SyncData:
        return _parse_sync_json(await GoogleDriveService._download_sync_json(token, file_id))

    @staticmethod
    async def mutate_sync_books(
        user_key: str, token: str, mutate: Callable[[Dict[str, Any]], bool]
    ) -> None:
        """
        Read-modify-write of the sync file's raw "books" mapping.

        Works on the raw JSON so entries this version cannot parse are kept, and never
        writes after a failed read. `mutate` returns False when nothing changed.
        """
        lock = _sync_locks.setdefault(user_key, asyncio.Lock())
        async with lock:
            file_id = await GoogleDriveService.find_sync_file(token)
            raw = await GoogleDriveService._download_sync_json(token, file_id) if file_id else {}
            books = raw.get("books")
            if not isinstance(books, dict):
                books = raw["books"] = {}
            if not mutate(books):
                return
            if file_id:
                await GoogleDriveService._write_sync_json(token, file_id, raw)
            else:
                await GoogleDriveService.create_sync_file(token, _parse_sync_json(raw))

    @staticmethod
    async def create_sync_file(token: str, sync_data: SyncData) -> str:
        boundary = "cloud_pdf_reader_boundary"
        metadata = {
            "name": "cloud_pdf_reader_sync.json",
            "mimeType": "application/json",
        }
        meta_json = json.dumps(metadata)
        body_json = json.dumps(sync_data.model_dump())

        parts = [
            f"--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{meta_json}\r\n",
            f"--{boundary}\r\nContent-Type: application/json\r\n\r\n{body_json}\r\n",
            f"--{boundary}--\r\n",
        ]
        body = "".join(parts).encode("utf-8")

        async with _drive_client() as client:
            resp = await client.post(
                "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart",
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": f"multipart/related; boundary={boundary}",
                },
                content=body,
            )
            check_drive_response(resp, "Failed to create sync metadata file")
            return resp.json()["id"]

    @staticmethod
    async def _write_sync_json(token: str, file_id: str, data: Dict[str, Any]) -> None:
        url = f"https://www.googleapis.com/upload/drive/v3/files/{file_id}?uploadType=media"
        async with _drive_client() as client:
            resp = await client.patch(
                url,
                headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
                content=json.dumps(data).encode("utf-8"),
            )
        check_drive_response(resp, "Failed to update sync metadata")

    @staticmethod
    async def update_sync_file(token: str, file_id: str, sync_data: SyncData) -> None:
        await GoogleDriveService._write_sync_json(token, file_id, sync_data.model_dump())

    @staticmethod
    async def find_or_create_sync_file(token: str) -> Tuple[str, SyncData]:
        file_id = await GoogleDriveService.find_sync_file(token)
        if file_id:
            # A failed read raises. Returning empty data here used to let the next
            # save overwrite every annotation with an empty file.
            return file_id, await GoogleDriveService.download_sync_data(token, file_id)
        sync_data = SyncData(books={})
        return await GoogleDriveService.create_sync_file(token, sync_data), sync_data

    @staticmethod
    async def list_pdf_files(token: str, folder_id: Optional[str] = None) -> List[Dict[str, Any]]:
        """Lists all PDF files, optionally only those directly inside folder_id."""
        query = "mimeType = 'application/pdf' and trashed = false"
        if folder_id:
            query += f" and '{folder_id}' in parents"
        return await GoogleDriveService._list_files(token, query, PDF_FIELDS, "modifiedTime desc")

    @staticmethod
    def list_folder_pdf_ids_sync(token: str, folder_id: str) -> List[str]:
        """Blocking variant used by the retrieval path, which runs in a worker thread."""
        ids: List[str] = []
        params: Dict[str, Any] = {
            "q": f"mimeType = 'application/pdf' and trashed = false and '{folder_id}' in parents",
            "fields": "nextPageToken,files(id)",
            "pageSize": 1000,
        }
        with httpx.Client(timeout=DRIVE_HTTP_TIMEOUT) as client:
            while True:
                resp = client.get(
                    "https://www.googleapis.com/drive/v3/files",
                    params=params,
                    headers={"Authorization": f"Bearer {token}"},
                )
                check_drive_response(resp, "Failed to list folder contents")
                data = resp.json()
                ids.extend(f["id"] for f in data.get("files", []))
                if not data.get("nextPageToken"):
                    return ids
                params["pageToken"] = data["nextPageToken"]

    @staticmethod
    async def download_pdf_content(token: str, file_id: str) -> bytes:
        url = f"https://www.googleapis.com/drive/v3/files/{file_id}?alt=media"
        async with _drive_client() as client:
            resp = await client.get(url, headers={"Authorization": f"Bearer {token}"})
            check_drive_response(resp, "Failed to download PDF content")
            return resp.content

    @staticmethod
    async def upload_pdf_file(
        token: str,
        filename: str,
        content_type: str,
        file_bytes: bytes,
        parent_folder_id: Optional[str] = None,
    ) -> str:
        boundary = "cloud_pdf_reader_upload_boundary"
        metadata: Dict[str, Any] = {
            "name": filename,
            "mimeType": content_type or "application/pdf",
        }
        if parent_folder_id:
            metadata["parents"] = [parent_folder_id]

        meta_json = json.dumps(metadata)
        meta_part = f"--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{meta_json}\r\n".encode("utf-8")
        media_header = f"--{boundary}\r\nContent-Type: {content_type or 'application/pdf'}\r\n\r\n".encode("utf-8")
        media_footer = f"\r\n--{boundary}--\r\n".encode("utf-8")

        body = meta_part + media_header + file_bytes + media_footer

        url = "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart"
        async with _drive_client() as client:
            resp = await client.post(
                url,
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": f"multipart/related; boundary={boundary}",
                },
                content=body,
            )
            check_drive_response(resp, "Failed to upload PDF file")
            return resp.json()["id"]

    @staticmethod
    async def delete_file(token: str, file_id: str) -> None:
        url = f"https://www.googleapis.com/drive/v3/files/{file_id}"
        async with _drive_client() as client:
            resp = await client.delete(url, headers={"Authorization": f"Bearer {token}"})
            check_drive_response(resp, "Failed to delete file from Google Drive")

    # ==========================================
    # Directory & Folder Management Methods
    # ==========================================

    @staticmethod
    async def list_folders(token: str, parent_id: Optional[str] = None) -> List[Dict[str, Any]]:
        """Lists all Drive folders, optionally only those directly inside parent_id."""
        query = f"mimeType = '{FOLDER_MIME}' and trashed = false"
        if parent_id:
            query += f" and '{parent_id}' in parents"
        return await GoogleDriveService._list_files(token, query, FOLDER_FIELDS, "name")

    @staticmethod
    async def get_folder(token: str, folder_id: str) -> Dict[str, Any]:
        """
        Gets details of a specific folder from Google Drive.
        """
        url = (
            f"https://www.googleapis.com/drive/v3/files/{folder_id}"
            f"?fields=id,name,parents,createdTime,modifiedTime"
        )
        async with _drive_client() as client:
            resp = await client.get(url, headers={"Authorization": f"Bearer {token}"})
            check_drive_response(resp, "Failed to retrieve directory details")
            return resp.json()

    @staticmethod
    async def create_folder(
        token: str,
        name: str,
        parent_folder_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Creates a new folder/directory in Google Drive.
        """
        metadata: Dict[str, Any] = {
            "name": name,
            "mimeType": "application/vnd.google-apps.folder",
        }
        if parent_folder_id:
            metadata["parents"] = [parent_folder_id]

        url = "https://www.googleapis.com/drive/v3/files?fields=id,name,parents,createdTime,modifiedTime"
        async with _drive_client() as client:
            resp = await client.post(
                url,
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/json",
                },
                json=metadata,
            )
            check_drive_response(resp, "Failed to create directory")
            return resp.json()

    @staticmethod
    async def get_file_metadata(token: str, file_id: str) -> Dict[str, Any]:
        """
        Retrieves metadata (id, name, webViewLink, parents) for a given Google Drive file.
        """
        url = f"https://www.googleapis.com/drive/v3/files/{file_id}?fields=id,name,size,md5Checksum,webViewLink,parents"
        async with _drive_client() as client:
            resp = await client.get(url, headers={"Authorization": f"Bearer {token}"})
            if resp.status_code != 200:
                return {}
            return resp.json()

    @staticmethod
    async def ensure_folder_path(
        token: str,
        folder_names: List[str],
        parent_id: Optional[str] = None,
    ) -> str:
        """
        Walks a hierarchy of folder names (e.g. ['Cloud PDF Reader Notes', 'Machine Learning']),
        finds or creates each folder in sequence, and returns the final destination folder ID.
        """
        current_parent_id = parent_id
        for raw_name in folder_names:
            name = (raw_name or "").strip()
            if not name:
                continue

            # Query existing folders under current_parent_id with this name
            query_parts = [
                "mimeType = 'application/vnd.google-apps.folder'",
                "trashed = false",
                f"name = '{name.replace("'", "\\'")}'",
            ]
            if current_parent_id:
                query_parts.append(f"'{current_parent_id}' in parents")

            search_query = urllib.parse.quote(" and ".join(query_parts))
            url = f"https://www.googleapis.com/drive/v3/files?q={search_query}&fields=files(id,name)&pageSize=1"

            async with _drive_client() as client:
                resp = await client.get(url, headers={"Authorization": f"Bearer {token}"})
                matched_folder_id = None
                if resp.status_code == 200:
                    files = resp.json().get("files", [])
                    if files:
                        matched_folder_id = files[0]["id"]

                if not matched_folder_id:
                    # Folder does not exist, create it
                    created = await GoogleDriveService.create_folder(
                        token=token,
                        name=name,
                        parent_folder_id=current_parent_id,
                    )
                    matched_folder_id = created["id"]

                current_parent_id = matched_folder_id

        if not current_parent_id:
            raise Exception("Failed to resolve destination folder in Google Drive.")
        return current_parent_id

    @staticmethod
    async def update_folder(
        token: str,
        folder_id: str,
        name: Optional[str] = None,
        parent_folder_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Renames or moves a folder in Google Drive.
        """
        params = {"fields": "id,name,parents,createdTime,modifiedTime"}
        body: Dict[str, Any] = {}
        if name:
            body["name"] = name

        url = f"https://www.googleapis.com/drive/v3/files/{folder_id}"
        async with _drive_client() as client:
            if parent_folder_id:
                # Fetch current parents to remove
                existing = await GoogleDriveService.get_folder(token, folder_id)
                prev_parents = ",".join(existing.get("parents", []))
                params["addParents"] = parent_folder_id
                if prev_parents:
                    params["removeParents"] = prev_parents

            resp = await client.patch(
                url,
                params=params,
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/json",
                },
                json=body if body else None,
            )
            check_drive_response(resp, "Failed to update directory")
            return resp.json()

    @staticmethod
    async def delete_folder(token: str, folder_id: str) -> None:
        """
        Deletes a folder/directory from Google Drive.
        """
        await GoogleDriveService.delete_file(token, folder_id)

    @staticmethod
    async def move_file_to_folder(
        token: str,
        file_id: str,
        target_folder_id: str,
    ) -> Dict[str, Any]:
        """
        Moves a file/book into a target folder in Google Drive.
        """
        # Retrieve existing parents to remove
        url_get = f"https://www.googleapis.com/drive/v3/files/{file_id}?fields=parents"
        async with _drive_client() as client:
            resp_get = await client.get(url_get, headers={"Authorization": f"Bearer {token}"})
            prev_parents = ""
            if resp_get.status_code == 200:
                prev_parents = ",".join(resp_get.json().get("parents", []))

            url_patch = f"https://www.googleapis.com/drive/v3/files/{file_id}"
            params = {
                "addParents": target_folder_id,
                "fields": "id,name,parents",
            }
            if prev_parents:
                params["removeParents"] = prev_parents

            resp_patch = await client.patch(
                url_patch,
                params=params,
                headers={"Authorization": f"Bearer {token}"},
            )
            check_drive_response(resp_patch, "Failed to move file to directory")
            return resp_patch.json()

    @staticmethod
    async def remove_file_from_folder(
        token: str,
        file_id: str,
        folder_id: str,
    ) -> Dict[str, Any]:
        """
        Removes a file/book from a folder in Google Drive.
        """
        url_patch = f"https://www.googleapis.com/drive/v3/files/{file_id}"
        params = {
            "removeParents": folder_id,
            "fields": "id,name,parents",
        }
        async with _drive_client() as client:
            resp_patch = await client.patch(
                url_patch,
                params=params,
                headers={"Authorization": f"Bearer {token}"},
            )
            check_drive_response(resp_patch, "Failed to remove file from directory")
            return resp_patch.json()




    @staticmethod
    async def list_drive_notes_by_document(token: str) -> List[Dict[str, Any]]:
        """
        Lists AI-generated notes stored in Google Drive, grouped by document folder:
        Cloud PDF Reader Notes / <Document Name> / <notes.pdf>
        Two parallel list calls, however many note folders there are.
        """
        folders, pdfs = await asyncio.gather(
            GoogleDriveService.list_folders(token),
            GoogleDriveService.list_pdf_files(token),
        )
        roots = {f["id"] for f in folders if f.get("name") == NOTES_ROOT_NAME}
        groups: List[Dict[str, Any]] = []
        for folder in folders:
            if not roots.intersection(folder.get("parents") or []):
                continue
            folder_id = folder["id"]
            folder_name = folder.get("name", "General Notes")
            notes = []
            for pdf in pdfs:
                if folder_id not in (pdf.get("parents") or []):
                    continue
                filename = pdf.get("name", "Untitled Note.pdf")
                notes.append({
                    "id": pdf["id"],
                    "filename": filename,
                    "title": filename.replace(".pdf", "").replace("_", " ").replace("-", " "),
                    "size": int(pdf["size"]) if pdf.get("size") else None,
                    "created_time": pdf.get("createdTime"),
                    "modified_time": pdf.get("modifiedTime"),
                    "folder_id": folder_id,
                    "document_name": folder_name,
                    "web_view_link": f"https://drive.google.com/file/d/{pdf['id']}/view",
                })
            groups.append({
                "folder_id": folder_id,
                "document_name": folder_name,
                "created_time": folder.get("createdTime"),
                "modified_time": folder.get("modifiedTime"),
                "notes": notes,
            })
        return groups


google_drive_service = GoogleDriveService()
