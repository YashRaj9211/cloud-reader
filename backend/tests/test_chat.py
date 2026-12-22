"""Streaming chat through the real ADK runner, with a scripted model instead of an LLM."""

from unittest import mock

from google.adk.agents import LlmAgent
from google.adk.models import BaseLlm, LlmResponse
from google.genai import types

from app.agents.chat_agent.tools import retrieve_document_context
from app.agents.orchestrator import ADKAgentOrchestrator
from app.controllers import chat as chat_controller
from test_indexing import IndexingTest as _Fixture


def _response(*parts, partial=None):
    return LlmResponse(content=types.Content(role="model", parts=list(parts)), partial=partial)


class ScriptedModel(BaseLlm):
    """Searches the document first, then streams an answer. Records what it was sent."""

    requests: list = []

    async def generate_content_async(self, llm_request, stream=False):
        self.requests.append(llm_request.contents)
        last = llm_request.contents[-1].parts[0]
        if not last.function_response:
            yield _response(types.Part.from_function_call(
                name="retrieve_document_context", args={"query": "gradient descent"}))
            return
        for piece in ("Hello ", "world"):
            yield _response(types.Part.from_text(text=piece), partial=True)
        yield _response(types.Part.from_text(text="Hello world"))


class ChatStreamTest(_Fixture):
    def setUp(self):
        super().setUp()
        self.model = ScriptedModel(model="scripted", requests=[])
        self.start_orchestrator()
        self.index()
        self.run_pipeline()

    def start_orchestrator(self):
        agent = LlmAgent(name="scripted_agent", model=self.model, tools=[retrieve_document_context])
        patcher = mock.patch.object(chat_controller, "adk_agent", ADKAgentOrchestrator(root=agent))
        patcher.start()
        self.addCleanup(patcher.stop)

    def new_session(self):
        return self.api.post("/api/chat/sessions", json={
            "title": "t", "scope_type": "DOCUMENT", "scope_id": "book1"}).json()["id"]

    def send(self, session, message):
        import json
        response = self.api.post(f"/api/chat/sessions/{session}/message", json={"message": message})
        self.assertEqual(response.status_code, 200, response.text)
        return [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]

    def test_answer_streams_once_with_citations(self):
        session = self.new_session()
        for _ in range(2):
            events = self.send(session, "Explain it")
            self.assertFalse([e for e in events if "error" in e], events)
            self.assertEqual("".join(e.get("chunk", "") for e in events), "Hello world")
            final = next(e for e in events if "assistant_message" in e)
            self.assertEqual(final["assistant_message"]["content"], "Hello world")
            self.assertGreater(len(final["sources"]), 0)

    def test_history_survives_a_restart_without_duplicates(self):
        session = self.new_session()
        self.send(session, "First question")
        self.start_orchestrator()
        self.model.requests.clear()
        self.send(session, "Second question")
        sent = [p.text for c in self.model.requests[0] for p in c.parts if p.text]
        self.assertEqual(sent, ["First question", "Hello world", "Second question"])


# Only run the tests of this class, not the inherited ones
for _name in dir(_Fixture):
    if _name.startswith("test_"):
        setattr(ChatStreamTest, _name, None)
del _Fixture
