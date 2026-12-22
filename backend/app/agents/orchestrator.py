"""
Multi-Agent Orchestrator & Memory Manager
=========================================
Orchestrates agent execution, memory management, session lifecycle,
and PostgreSQL rehydration across the root agent and specialized sub-agents.
"""

import logging
from typing import Any, Dict, List, Optional, Tuple

from google.adk.agents import BaseAgent
from google.adk.agents.run_config import RunConfig, StreamingMode
from google.adk.events import Event
from google.adk.memory import InMemoryMemoryService
from google.adk.runners import Runner
from google.adk.sessions import InMemorySessionService
from google.genai import types
from sqlalchemy.orm import Session

from app.agents.chat_agent.agent import chat_agent
from app.agents.p5js_agent.agent import p5js_agent
from app.agents.pdf_notes_agent.agent import pdf_notes_agent
from app.agents.root_agent.agent import root_agent
from app.models.chat import ChatMessage, ChatSession
from app.schema.chat import SourceCitation
from app.schema.enums import MessageRole

logger = logging.getLogger(__name__)

APP_NAME = "cloud_pdf_reader"


class ADKAgentOrchestrator:
    """
    Central Google ADK 2.0 Orchestrator:
    - In-Memory & Distributed Session state management
    - Memory management across interactions
    - PostgreSQL rehydration for session persistence
    - Runner execution and event handling
    """

    def __init__(self, root: Optional[BaseAgent] = None, app_name: str = APP_NAME):
        self.app_name = app_name
        self._root_agent = root or root_agent
        self._chat_agent = chat_agent
        self._p5js_agent = p5js_agent
        self._pdf_notes_agent = pdf_notes_agent
        self._session_service = InMemorySessionService()
        self._memory_service = InMemoryMemoryService()
        self._runner: Optional[Runner] = None

    @property
    def root_agent(self) -> BaseAgent:
        return self._root_agent

    @property
    def chat_agent(self) -> BaseAgent:
        return self._chat_agent

    @property
    def p5js_agent(self) -> BaseAgent:
        return self._p5js_agent

    @property
    def pdf_notes_agent(self) -> BaseAgent:
        return self._pdf_notes_agent

    # For backward-compatibility with code expecting orchestrator.agent
    @property
    def agent(self) -> BaseAgent:
        return self._root_agent

    @property
    def session_service(self) -> InMemorySessionService:
        return self._session_service

    @property
    def memory_service(self) -> InMemoryMemoryService:
        return self._memory_service

    @property
    def runner(self) -> Runner:
        if self._runner is None:
            self._runner = Runner(
                agent=self._root_agent,
                app_name=self.app_name,
                session_service=self._session_service,
                memory_service=self._memory_service,
            )
        return self._runner

    async def get_or_create_session(
        self,
        session_id: str,
        user_id: str,
        scope_type: str,
        scope_id: Optional[str] = None,
        db: Optional[Session] = None,
        access_token: Optional[str] = None,
        document_name: Optional[str] = None,
    ):
        """
        Retrieves or initializes an ADK session, rehydrating prior PostgreSQL messages if new to cache.
        """
        try:
            adk_session = await self._session_service.get_session(
                app_name=self.app_name,
                user_id=user_id,
                session_id=session_id,
            )
        except Exception:
            adk_session = None

        if adk_session is None:
            adk_session = await self._session_service.create_session(
                app_name=self.app_name,
                user_id=user_id,
                session_id=session_id,
                state={
                    "user_id": user_id,
                    "scope_type": scope_type,
                    "scope_id": scope_id or "",
                    "session_id": session_id,
                    "last_sources": [],
                    "access_token": access_token or "",
                    "document_name": document_name or "",
                },
            )

            # Rehydrate previous messages from PostgreSQL if DB session is provided
            if db is not None:
                prior_messages = (
                    db.query(ChatMessage)
                    .filter(ChatMessage.session_id == session_id)
                    .order_by(ChatMessage.created_at.asc())
                    .all()
                )
                # The message of this turn is already saved, and the runner adds it itself
                if prior_messages and prior_messages[-1].role == MessageRole.USER:
                    prior_messages.pop()
                for msg in prior_messages:
                    role = "user" if msg.role == MessageRole.USER else "model"
                    evt = Event(
                        author="user" if role == "user" else self._root_agent.name,
                        content=types.Content(
                            role=role,
                            parts=[types.Part.from_text(text=msg.content)],
                        )
                    )
                    await self._session_service.append_event(session=adk_session, event=evt)

        return adk_session

    @staticmethod
    def _turn_state(
        session: ChatSession, user_id: str, access_token: Optional[str], document_name: Optional[str]
    ) -> Dict[str, Any]:
        """
        Session state for one turn. It has to go through run_async(state_delta=...):
        get_session() returns a copy, so assigning to its state changes nothing.
        """
        return {
            "user_id": user_id,
            "scope_type": session.scope_type.value,
            "scope_id": session.scope_id or "",
            "access_token": access_token or "",
            "document_name": document_name or "",
            "last_sources": [],
            "generated_pdf": None,
        }

    async def execute_turn(
        self,
        session: ChatSession,
        user_message: str,
        user_id: str,
        db: Session,
        access_token: Optional[str] = None,
        document_name: Optional[str] = None,
    ) -> Tuple[str, List[SourceCitation]]:
        """
        Orchestrates an agent conversational turn:
        1. Ensures session is loaded & rehydrated.
        2. Executes the ADK Runner asynchronously.
        3. Collects response parts and extracts source citations.
        4. Updates long-term memory with completed turn.
        """
        await self.get_or_create_session(
            session_id=session.id,
            user_id=user_id,
            scope_type=session.scope_type.value,
            scope_id=session.scope_id or "",
            db=db,
            access_token=access_token,
            document_name=document_name,
        )

        assistant_parts: List[str] = []

        async for event in self.runner.run_async(
            user_id=user_id,
            session_id=session.id,
            new_message=types.Content(
                role="user",
                parts=[types.Part.from_text(text=user_message)],
            ),
            state_delta=self._turn_state(session, user_id, access_token, document_name),
        ):
            if event.is_final_response() and event.content and event.content.parts:
                for part in event.content.parts:
                    if part.text:
                        assistant_parts.append(part.text)

        # Retrieve updated sources from state
        updated_session = await self._session_service.get_session(
            app_name=self.app_name,
            user_id=user_id,
            session_id=session.id,
        )
        raw_sources = updated_session.state.get("last_sources") or []
        citations = [SourceCitation(**src) for src in raw_sources]

        assistant_text = "".join(assistant_parts).strip()
        if not assistant_text:
            assistant_text = "I could not generate an answer based on the indexed document passages."

        # Memory management: commit session turn to long-term memory
        try:
            await self._memory_service.add_session_to_memory(updated_session)
        except Exception as mem_err:
            logger.debug("Could not add session turn to memory service: %s", mem_err)

        return assistant_text, citations

    async def execute_turn_stream(
        self,
        session: ChatSession,
        user_message: str,
        user_id: str,
        db: Session,
        access_token: Optional[str] = None,
        document_name: Optional[str] = None,
    ):
        """
        Orchestrates an agent conversational turn with streaming output:
        1. Yields JSON chunks containing text as they are generated.
        2. Yields a final JSON chunk containing the full text and citations.
        """
        await self.get_or_create_session(
            session_id=session.id,
            user_id=user_id,
            scope_type=session.scope_type.value,
            scope_id=session.scope_id or "",
            db=db,
            access_token=access_token,
            document_name=document_name,
        )

        assistant_parts: List[str] = []
        streamed = False

        async for event in self.runner.run_async(
            user_id=user_id,
            session_id=session.id,
            new_message=types.Content(
                role="user",
                parts=[types.Part.from_text(text=user_message)],
            ),
            state_delta=self._turn_state(session, user_id, access_token, document_name),
            run_config=RunConfig(streaming_mode=StreamingMode.SSE),
        ):
            # Check for tool / agent actions to provide real-time status to the user
            try:
                fn_calls = event.get_function_calls() if hasattr(event, "get_function_calls") else []
                if fn_calls:
                    for fc in fn_calls:
                        name = getattr(fc, "name", "")
                        if "retrieve" in name:
                            yield {"type": "status", "status": "Searching indexed document passages..."}
                        elif "p5js" in name:
                            yield {"type": "status", "status": "Generating interactive simulation..."}
                        elif "pdf_note" in name:
                            yield {"type": "status", "status": "Synthesizing and compiling PDF study notes..."}
                        elif "memory" in name:
                            yield {"type": "status", "status": "Checking conversation history..."}
                        else:
                            yield {"type": "status", "status": f"Running action ({name})..."}
            except Exception as e:
                logger.debug("Error inspecting event function calls: %s", e)

            # Stream partial chunks and thoughts as they arrive
            if event.partial and event.content and event.content.parts:
                for part in event.content.parts:
                    # Model thinking / reasoning part
                    if getattr(part, "thought", False):
                        text_val = getattr(part, "text", None) or ""
                        if text_val:
                            yield {"type": "thought", "text": text_val}
                    elif getattr(part, "text", None):
                        streamed = True
                        yield {"type": "chunk", "text": part.text}

            # Collect the final complete response text for memory and the final payload
            if event.is_final_response() and event.content and event.content.parts:
                for part in event.content.parts:
                    if getattr(part, "thought", False):
                        continue
                    if getattr(part, "text", None):
                        assistant_parts.append(part.text)
                        if not streamed:  # the model answered without streaming
                            yield {"type": "chunk", "text": part.text}
                streamed = False

        # Retrieve updated sources from state
        updated_session = await self._session_service.get_session(
            app_name=self.app_name,
            user_id=user_id,
            session_id=session.id,
        )
        raw_sources = updated_session.state.get("last_sources") or []
        citations = [SourceCitation(**src) for src in raw_sources]

        # Extract any in-memory generated PDF to forward to client
        generated_pdf = updated_session.state.get("generated_pdf")

        assistant_text = "".join(assistant_parts).strip()
        if not assistant_text:
            assistant_text = "I could not generate an answer based on the indexed document passages."
            yield {"type": "chunk", "text": assistant_text}

        # Memory management: commit session turn to long-term memory
        try:
            await self._memory_service.add_session_to_memory(updated_session)
        except Exception as mem_err:
            logger.debug("Could not add session turn to memory service: %s", mem_err)

        yield {
            "type": "done",
            "text": assistant_text,
            "sources": [c.model_dump() for c in citations],
            "generated_pdf": generated_pdf,
        }

# Default singleton orchestrator instance
adk_agent = ADKAgentOrchestrator()
