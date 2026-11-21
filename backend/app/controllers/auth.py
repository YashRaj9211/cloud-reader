import os
import re
import time
from typing import Optional
from urllib.parse import urlencode, urlparse
from fastapi import HTTPException, Request, Response, status
from fastapi.responses import RedirectResponse
from app.config import FRONTEND_URL, TOKEN_STORAGE_COOKIE, COOKIE_SECURE, COOKIE_SAMESITE
from app.schemas import AuthStatus, GoogleTokenRequest, User
from app.services.google_auth_service import google_auth_service
from app.services.session_store import session_store


_LOCAL_HOSTS = {"localhost", "127.0.0.1"}
_TRUSTED_ORIGIN_RE = re.compile(r"^https://([a-z0-9-]+\.)*prjly\.org$")


def _safe_frontend_target(state: Optional[str]) -> str:
    """
    The OAuth `state` may carry the frontend origin to return to (local testing).
    Only trusted origins are honoured: the session token is appended to this URL,
    so an arbitrary origin here would hand the user's session to a third party.
    """
    if not state or not state.startswith("http"):
        return FRONTEND_URL
    parsed = urlparse(state)
    origin = f"{parsed.scheme}://{parsed.netloc}".lower()
    extra = {o.strip().rstrip("/").lower() for o in os.getenv("CORS_ORIGINS", "").split(",") if o.strip()}
    if (
        origin == FRONTEND_URL.rstrip("/").lower()
        or origin in extra
        or (parsed.hostname in _LOCAL_HOSTS and parsed.scheme in ("http", "https"))
        or _TRUSTED_ORIGIN_RE.match(origin)
    ):
        return state
    return FRONTEND_URL


def _with_query(url: str, params: dict) -> str:
    sep = "&" if "?" in url else "?"
    return f"{url}{sep}{urlencode(params)}"


async def get_auth_url_controller(redirect_uri: Optional[str] = None, state: Optional[str] = None) -> dict:
    """Returns the Google OAuth consent URL"""
    url = google_auth_service.get_authorization_url(redirect_uri=redirect_uri, state=state)
    return {"url": url}


async def oauth_callback_controller(code: str, state: Optional[str] = None) -> RedirectResponse:
    """Google OAuth redirect callback endpoint handler"""
    try:
        token_data = await google_auth_service.exchange_code_for_tokens(code)
        access_token = token_data.get("access_token")
        refresh_token = token_data.get("refresh_token")
        expires_in = token_data.get("expires_in", 3600)
        user = await google_auth_service.fetch_user_info(access_token)

        session_token = google_auth_service.create_session_token(
            user=user,
            access_token=access_token,
            refresh_token=refresh_token,
            expires_in=expires_in,
        )

        # Save session in Redis
        await session_store.save_session(
            session_id=session_token,
            user=user.model_dump(),
            access_token=access_token,
            refresh_token=refresh_token,
            expires_at=time.time() + expires_in,
        )

        # Support local frontend testing: if state contains a valid HTTP(S) origin, redirect there
        frontend_target = _safe_frontend_target(state)
        redirect_target = _with_query(frontend_target, {"auth_success": 1, "token": session_token})
        res = RedirectResponse(url=redirect_target)
        res.set_cookie(
            key=TOKEN_STORAGE_COOKIE,
            value=session_token,
            httponly=True,
            samesite=COOKIE_SAMESITE,
            secure=COOKIE_SECURE,
            max_age=15 * 24 * 3600,
        )
        return res
    except Exception as e:
        frontend_target = _safe_frontend_target(state)
        redirect_err = _with_query(frontend_target, {"auth_error": str(e)})
        return RedirectResponse(url=redirect_err)


async def exchange_token_controller(payload: GoogleTokenRequest, response: Response) -> dict:
    """
    Exchanges authorization code or accepts access token,
    validates with Google and sets up a session.
    """
    try:
        access_token = payload.access_token
        refresh_token = None
        expires_in = 3600

        if payload.code:
            token_data = await google_auth_service.exchange_code_for_tokens(
                payload.code,
                redirect_uri=payload.redirect_uri
            )
            access_token = token_data.get("access_token")
            refresh_token = token_data.get("refresh_token")
            expires_in = token_data.get("expires_in", 3600)

        if not access_token:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Either 'code' or 'access_token' must be provided."
            )

        user = await google_auth_service.fetch_user_info(access_token)
        session_token = google_auth_service.create_session_token(
            user=user,
            access_token=access_token,
            refresh_token=refresh_token,
            expires_in=expires_in,
        )

        # Save session in Redis
        await session_store.save_session(
            session_id=session_token,
            user=user.model_dump(),
            access_token=access_token,
            refresh_token=refresh_token,
            expires_at=time.time() + expires_in,
        )

        response.set_cookie(
            key=TOKEN_STORAGE_COOKIE,
            value=session_token,
            httponly=True,
            samesite=COOKIE_SAMESITE,
            secure=COOKIE_SECURE,
            max_age=15 * 24 * 3600,
        )

        return {
            "authenticated": True,
            "user": user,
            "session_token": session_token,
            "access_token": access_token
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Authentication failed: {str(e)}"
        )


async def get_current_user_profile_controller(auth_data: tuple[User, str]) -> AuthStatus:
    """Returns the authenticated user's profile"""
    user, _ = auth_data
    return AuthStatus(authenticated=True, user=user)


async def logout_controller(request: Request, response: Response) -> dict:
    """Clears the session from Redis and cookie"""
    session_id = getattr(request.state, "session_id", None) or request.cookies.get(TOKEN_STORAGE_COOKIE)
    if session_id:
        await session_store.delete_session(session_id)
    response.delete_cookie(TOKEN_STORAGE_COOKIE)
    return {"message": "Successfully logged out"}
