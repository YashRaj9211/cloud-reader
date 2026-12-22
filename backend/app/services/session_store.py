import json
import logging
import time
from typing import Optional, Dict, Any
from app.configs.redis.config import get_async_redis_client, SESSION_CACHE_TTL

logger = logging.getLogger("app.services.session_store")

# ponytail: In-memory fallback if Redis connection is not established or down.
# Ceiling: Won't share state across multiple worker processes.
# Upgrade path: Run Redis cluster with persistent storage (AOF/RDB) or persist sessions directly in PostgreSQL.
_memory_session_store: Dict[str, Dict[str, Any]] = {}

# After a failure, skip Redis for a while instead of waiting for a timeout on every request.
REDIS_RETRY_SECONDS = 30
_redis_down_until = 0.0


def _redis():
    if time.monotonic() < _redis_down_until:
        raise ConnectionError("Redis was unreachable moments ago")
    return get_async_redis_client()


def _note_redis_failure(action: str, error: Exception) -> None:
    global _redis_down_until
    now = time.monotonic()
    if now >= _redis_down_until:
        _redis_down_until = now + REDIS_RETRY_SECONDS
        logger.warning("Redis unavailable for %s, using memory for %ds: %s", action, REDIS_RETRY_SECONDS, error)


class SessionStore:
    """
    Manages OAuth session tokens in Redis with in-memory fallback.
    """

    @staticmethod
    def _key(session_id: str) -> str:
        return f"session:{session_id}"

    @classmethod
    async def save_session(
        cls,
        session_id: str,
        user: Dict[str, Any],
        access_token: str,
        refresh_token: Optional[str] = None,
        expires_at: Optional[float] = None,
        ttl_seconds: int = SESSION_CACHE_TTL,
    ) -> None:
        session_data = {
            "user": user,
            "access_token": access_token,
            "refresh_token": refresh_token,
            "expires_at": expires_at,
        }
        try:
            redis_client = _redis()
            await redis_client.set(
                cls._key(session_id),
                json.dumps(session_data),
                ex=ttl_seconds,
            )
        except Exception as e:
            _note_redis_failure("saving session", e)
            _memory_session_store[session_id] = session_data

    @classmethod
    async def get_session(
        cls,
        session_id: str,
        refresh_ttl: bool = True,
        ttl_seconds: int = SESSION_CACHE_TTL,
    ) -> Optional[Dict[str, Any]]:
        try:
            redis_client = _redis()
            raw_data = await redis_client.get(cls._key(session_id))
            if raw_data:
                if refresh_ttl:
                    # Extend TTL for active session (sliding 15-day window)
                    await redis_client.expire(cls._key(session_id), ttl_seconds)
                return json.loads(raw_data)
        except Exception as e:
            _note_redis_failure("retrieving session", e)
        
        return _memory_session_store.get(session_id)

    @classmethod
    async def update_access_token(
        cls,
        session_id: str,
        new_access_token: str,
        expires_at: Optional[float] = None,
        new_refresh_token: Optional[str] = None,
        user: Optional[Dict[str, Any]] = None,
        ttl_seconds: int = SESSION_CACHE_TTL,
    ) -> None:
        session_data = await cls.get_session(session_id, refresh_ttl=False)
        if not session_data:
            if user:
                session_data = {
                    "user": user,
                    "access_token": new_access_token,
                    "refresh_token": new_refresh_token,
                    "expires_at": expires_at,
                }
            else:
                return

        session_data["access_token"] = new_access_token
        if expires_at is not None:
            session_data["expires_at"] = expires_at
        if new_refresh_token:
            session_data["refresh_token"] = new_refresh_token

        try:
            redis_client = _redis()
            await redis_client.set(
                cls._key(session_id),
                json.dumps(session_data),
                ex=ttl_seconds,
            )
        except Exception as e:
            _note_redis_failure("updating session", e)
            _memory_session_store[session_id] = session_data

    @classmethod
    async def delete_session(cls, session_id: str) -> None:
        try:
            redis_client = _redis()
            await redis_client.delete(cls._key(session_id))
        except Exception as e:
            _note_redis_failure("deleting session", e)
        
        _memory_session_store.pop(session_id, None)


session_store = SessionStore()
