# System Flows & Data Pipelines: Cloud PDF Reader

This document details the primary lifecycle and data flows within **Cloud PDF Reader**, covering user authentication, PDF ingestion, annotation synchronization, and RAG chat interaction.

---

## 1. Authentication, 15-Day Session & Token Refresh Flow

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Frontend as Frontend (React / Vite)
    participant Middleware as Auth Middleware
    participant Backend as FastAPI Backend
    participant Redis as Redis Session Store (15-Day TTL)
    participant Google as Google OAuth & Drive
    participant DB as Neon PostgreSQL

    User->>Frontend: Click "Sign in with Google"
    Frontend->>Backend: GET /api/auth/url (passes state & origin)
    Backend-->>Frontend: Return Google OAuth authorization URL (access_type=offline, prompt=consent)
    Frontend->>Google: Redirect to OAuth Consent Screen
    User->>Google: Consent & Authenticate
    Google-->>Backend: Redirect with auth code (/api/auth/callback)
    Backend->>Google: Exchange code for Access & Refresh Tokens
    Google-->>Backend: Access token (1h), Refresh token, Profile info
    Backend->>Redis: Save session (TTL = 15 days, access_token, refresh_token, expires_at)
    Backend->>DB: Upsert User record
    Backend-->>Frontend: Redirect (?auth_success=1&token=JWT) + Set 15-Day HttpOnly Cookie
    
    Note over Frontend,Google: Subsequent Requests (within 15 days)
    Frontend->>Middleware: API Request with Bearer Token / Cookie
    Middleware->>Redis: Get session & Touch TTL (Slide 15-day window)
    alt Access token is expired (>= 1 hour) and refresh token present
        Middleware->>Google: POST /token (grant_type=refresh_token)
        Google-->>Middleware: New Access Token (1h)
        Middleware->>Redis: Update access_token & new expires_at (Reset 15-day TTL)
    end
    Middleware->>Backend: Forward request with valid access token
    Backend->>Google: Call Drive API (list_books, sync, etc.)
    Google-->>Backend: 200 OK Response
    Backend-->>Frontend: Success Response
```

---

## 2. Book Ingestion & Kafka Processing Pipeline

When a user imports or uploads a book, it is pushed through an asynchronous Kafka pipeline for text extraction, chunking, embedding, and vector storage.

```mermaid
flowchart TD
    A[User uploads PDF / links Google Drive file] --> B[POST /api/books/upload]
    B --> C[Persist Book metadata in PostgreSQL]
    C --> D[Kafka Producer emits 'pdf.ingest.init']

    subgraph Kafka Event Pipeline
        D --> E[fetch_worker]
        E -->|Download binary / buffer| F['pdf.fetch.completed']
        F --> G[parse_worker]
        G -->|Extract text per page| H['pdf.parse.completed']
        H --> I[chunk_worker]
        I -->|Sliding-window semantic chunks with page info| J['pdf.chunk.completed']
        J --> K[embed_worker]
        K -->|Generate dense embeddings via NVIDIA model| L['pdf.embed.completed']
        L --> M[store_worker]
        M -->|Store vectors & metadata| N[(ChromaDB Vector Store)]
        M -->|Update status to COMPLETED / READY| O[(PostgreSQL BookRagStatus)]
    end

    subgraph Error Handling
        E -.->|On Failure| DLQ[dlq_worker / Dead Letter Queue]
        G -.->|On Failure| DLQ
        I -.->|On Failure| DLQ
        K -.->|On Failure| DLQ
        M -.->|On Failure| DLQ
        DLQ -->|Set status=FAILED with error details| O
    end
```

### 2.1 Index Status & Lifecycle

`GET /api/books` returns books, reading progress, folders and one index status per book, so the
dashboard is complete after a single request. `services/index_status_service.py` derives the status;
reading it never changes it.

```mermaid
stateDiagram-v2
    [*] --> UPLOADED: never indexed
    UPLOADED --> PROCESSING: POST /api/books/{id}/index
    PROCESSING --> INDEXED: all chunks verified in ChromaDB
    PROCESSING --> FAILED: stage error, or no progress for 30 min
    INDEXED --> NEEDS_REINDEX: vectors missing, or file changed in Drive
    NEEDS_REINDEX --> PROCESSING: Restore index
    FAILED --> PROCESSING: Retry
    INDEXED --> UPLOADED: DELETE /api/books/{id}/index
```

- **No needless re-indexing**: `already_indexed` / `already_processing` are answered without work.
  An unreachable ChromaDB never invalidates an index.
- **Cheap rebuilds**: PDF, Markdown and embeddings are cached on disk per document. Removing a book
  from the index keeps them; deleting the book removes them.
- **Run ids**: every event carries the id of its run (`pipeline/state.py`); events of superseded,
  cancelled or failed runs are dropped. Chunk ids are `{document_id}:{index}`, so redelivery overwrites.
- **Commit after processing**: workers (`pipeline/workers/base.py`) commit a message once handled and
  reconnect to Kafka with backoff.
- The UI maps a status to label and percentage in one place, `frontend/src/lib/indexing.ts`, and polls
  `GET /api/books/{id}/index-status` only while a book is `PROCESSING`.

---

## 3. Reading, Annotation & Text Selection Flow

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Reader as PDF Reader UI
    participant TextLayer as TextLayer (PDFPageItem)
    participant Overlay as Interactive Overlay
    participant Store as Client Store (Zustand / Local State)
    participant Backend as FastAPI (/api/sync)
    participant Drive as Google Drive / DB

    Note over User,TextLayer: View mode — text selection enabled (mouse & mobile touch)
    User->>TextLayer: Select text (mouse drag, or mobile touch long-press & handle adjust)
    TextLayer-->>User: Browser selection box (strictly transparent spans & ::selection, zero duplicate text overlay)
    User->>TextLayer: Release touch/mouse (touchend / mouseup / debounced selectionchange)
    TextLayer->>Reader: updateSelectionBar() → readSelection(): lines per page, in percent (text nodes only)
    Reader-->>User: Show floating action bar (Highlight / Copy / Note) with coarse touch targets

    alt User clicks Highlight
        User->>Reader: handleSelectionHighlight()
        Reader->>Store: onAddHighlight({ page, x%, y%, width%, height%, rects, text }) for each selected page
        Store->>Backend: POST /api/sync (debounced)
        Backend->>Drive: Persist annotation JSON
    else User clicks Copy
        User->>Reader: handleSelectionCopy()
        Reader->>Reader: copyText(text) (falls back to execCommand without a clipboard API, e.g. on http)
    else User clicks Note
        User->>Reader: handleSelectionNote()
        Reader-->>User: Open sticky note popup pre-filled with selected text
        User->>Reader: Save note (with unique ID and ISO timestamp)
        Reader->>Store: onAddNote({ id, page, x%, y%, text, createdAt })
    else User clicks away / clears selection
        TextLayer->>Reader: document 'selectionchange' (isCollapsed) → dismiss floating bar
    end

    Note over User,Reader: Annotation Sidebar navigation
    opt User clicks note in AnnotationPanel
        User->>Reader: onPageSelect(page, noteId)
        Reader->>Reader: scrollToPage(page, 'smooth') + setSelectedNote(note)
        Reader-->>User: Scroll view to page and pop open note card
    end

    Note over User,Overlay: Drawing mode — annotations enabled
    User->>Overlay: Switch toolMode to ink/shape/eraser
    Overlay->>Overlay: pointer-events: auto (overlay captures all input)
    User->>Overlay: Draw / erase / place shape
    Note over Overlay: Eraser: erase() (lib/eraser.ts) updates a local preview on every move;<br/>on release the changed strokes, shapes and highlights are deleted and their remains added
    Overlay->>Store: onAddInkStroke / onDeleteInkStroke / onDeleteHighlight / onAddShape / etc.
    Store->>Backend: POST /api/sync (Debounced delta or snapshot)
    Backend->>Drive: Persist annotation JSON to Drive / App Data
    Backend-->>Store: 200 OK (Sync confirmed + version timestamp)
```

### 3.0 Library Home

- After sign-in, `loadLibrary()` no longer opens the last-read book. While `activePdf` is null, `MainDashboard` renders `components/library/LibraryHome.tsx` full screen in place of the reader chrome.
- `LibraryHome` shows each Drive folder (`folders`, with books matched by `book.directoryId`) as a coloured folder card with up to three document sheets peeking out, plus a grey "Not in a folder" card for the rest. Opening a card shows `FolderView` (`components/library/FolderView.tsx`): a panel washed in the folder's colour with the folder name as a large headline, a reading summary (in progress / finished, last read), a horizontal shelf of typographic covers sorted by last read, filter tabs with counts (All, Reading, Not started, Finished) and a list of the documents with reading progress. Opening a document calls `selectBook()`.
- Document and folder management lives in `FolderView`, now that the reader has no document sidebar. Each document row has a menu with Index for AI / Remove from AI index (`startIndexing` / `unindexBook`), Move to folder (`moveBookToFolder`), Take out of folder (`removeBookFromFolder`) and Delete (`deleteBook`). The folder's own menu has Rename (`renameFolder`) and Delete folder (`deleteFolder`).
- The heading row has a round **+** menu (upload a PDF via `uploadBook()`, new folder via `createFolder()`) and a "Keep reading" pill for the most recently read book. A floating pill nav at the bottom holds Calendar (`ReadingCalendar`: a month grid placing each book on the day it was last read), Library, Search (`CommandPalette`), Upload, AI chat (`toggleChat`) and an account menu (dark mode, sign out).
- The reader's back button calls `closeBook()`. It saves the current page to `localStorage`, flushes pending Drive saves, and clears `activeBookId` / `activePdf`, which returns the app to the home.
- Decorative transparent images are loaded from `frontend/public/library/` through `AssetSlot`. A missing file shows a dashed placeholder in development and renders nothing in production. The files the app has a place for, with a prompt for each, are in `docs/IMAGE_PROMPTS.md`.
- **First visit**: `LibraryHome` shows `library/Onboarding.tsx` when the library has loaded without an error, holds no books and no folders, and `localStorage.cloudreader_onboarded` is not set. Steps: choose folders (`createFolder` for each) → try the highlighter on a sample page (local only) → add a PDF (`uploadBook`, which opens it). Skipping or choosing a file sets the flag; **Show the intro** in the account menu opens it again.
- **Upload**: from the add menu, the nav, the empty library, the intro, or by dropping a file anywhere on the library. `uploadBook` rejects files that are not PDFs and sets `uploadingName`, which drives the progress message.

- The reader shares the library theme: ink accent (`--color-brand`), warm paper surfaces and Geist. Account actions (sign-out) live in the library home's account menu.

### 3.1 Reader Bar & Tool Pill

The reader has no document list: switching documents goes back through the folders. It keeps two pieces of chrome.

- **Reader bar** (`components/reader/ReaderBar.tsx`, one row at the top):
  - A round back button with the folder name above the document title (`closeBook()` returns to that folder, through `libraryFolderId`).
  - Search (`CommandPalette`, `Ctrl/⌘+K`), a **More** menu and a black **Ask** pill that opens the AI chat (`toggleChat`).
  - **More** holds what is used less often: Show Pages / Text / Both (`setViewMode` with `pdf` / `markdown` / `split`), Notes and highlights (`AnnotationPanel`), the AI index action (`describeIndexing`: Index for AI, Restore index, Retry, or the progress while indexing), dark mode, and the Drive save state. An orange dot on **More** marks a document whose index is missing, outdated or failed. While indexing, the bar also shows the percentage.
- **Tool pill** (`PDFReader.tsx`, floating at the bottom of the page area, like the library nav):
  - Page back / page number input / page forward, then Select, Highlight, Note, Pen, a Shapes button (Rectangle, Circle, Line, Arrow, Text box) and Eraser, whose menu offers the stroke and the partial eraser. On phones under 390 px the page arrows are hidden while an annotation tool is in use. The colour swatch appears only while a drawing tool is in use; it edits the highlight colour (`hlColor`) under Highlight and the pen/shape/text colour (`annotColor`) otherwise.
  - **More** in the pill: zoom (−, 100% reset, +), Lock zoom (`viewLocked`; a small lock on the button shows that it is on), Find in document, Pages and contents (`ThumbnailSidebar`, now closed by default), Continuous scroll, Full screen and Reading buddy: a picker with a preview of each pet (frog, cat, rat, goat) and Off, stored in `localStorage['cloudreader_pet']`; the frog is the default.
  - **Reading buddy** (`components/reader/PixelPet.tsx`): a 14×11 pixel pet drawn as SVG rects (`PETS` holds each animal as rows of colour keys plus row patches for blink, sleep, happy, two walk steps and a jump) that sits on the pill's top edge.
    - It walks to the button of the tool in use (positions measured in layout units with `offsetLeft`, so browser zoom does not throw it off). Under Highlight it holds a pixel highlighter, under Pen a pencil.
    - Reactions by kind of new mark: a highlight draws a yellow swipe under its feet; a pen stroke makes the pencil scribble with dots appearing; a note, shape or text box gives a pixel heart. A page turn makes it hop; the last page bursts into sparks.
    - Hovering it makes it smile and wiggle; clicking it pets it (heart and hop).
    - Idle: after 20 s without a page turn, tool change, mark, hover or click it strolls to random spots along the pill; after 60 s it falls asleep where it stands. Any of those wakes it and sends it back to the tool.
    - With reduced motion it does not walk, wander or hop; it only changes expression.
  - The pill's menus open upwards as `fixed` popovers placed with `getBoundingClientRect()`. They sit outside the pill's centred wrapper, because its `transform` would otherwise become their containing block. They close on outside click, resize and pill scroll.
  - The page area has extra bottom padding so the last lines are not hidden behind the pill.
  - The page scroll container is `isolate`, so each page's drawing surface (`z-30`, crosshair cursor) stays below the pill (`z-40`). Without that, in any drawing tool the surface covered the pill and a tool could only be changed after going back to Select.
- **Find Bar** (`Ctrl/⌘+F`): `PDFReader` runs `searchDocument` 250 ms after typing stops, passes `searchHits` and `activeHit` to every page, and turns to the page of the active match; the page measures its matches with `matchRects` on its text layer and scrolls the active one into view.

---

## 4. Google ADK 2.0 Multi-Agent Orchestration & Animation Flow

````mermaid
sequenceDiagram
    autonumber
    actor Reader as User / Reader
    participant UI as Chat Panel
    participant Controller as Chat Controller (/api/chat)
    participant AgentOrchestrator as ADK Multi-Agent Orchestrator (app/agents)
    participant RootAgent as Root Coordinator Agent (root_agent)
    participant ChatAgent as Document RAG Agent (cloud_pdf_rag_agent)
    participant P5Agent as P5.js Creative Agent (p5js_agent via AgentTool)
    participant SkillTools as SkillToolset (p5js skill)
    participant Runner as ADK Runner
    participant DB as Neon PostgreSQL

    Reader->>UI: Submit request: "Explain bubble sort and animate it with p5js"
    UI->>Controller: POST /api/chat/sessions/{id}/messages
    Controller->>DB: Save User message
    Controller->>AgentOrchestrator: execute_turn_stream(session, user_message, user_id, db)

    AgentOrchestrator->>Runner: run_async(user_id, session_id, new_message)
    Note over Runner,RootAgent: Runner executes Root Coordinator with tools=[p5js_agent] & sub_agents=[chat_agent]

    alt Document research needed
        RootAgent->>ChatAgent: Transfer to cloud_pdf_rag_agent
        ChatAgent->>ChatAgent: Call retrieve_document_context() & search_conversation_memory()
        ChatAgent-->>RootAgent: Return grounded context snippets & citations
    end

    alt Animation / Visualization requested
        RootAgent->>P5Agent: Invoke AgentTool(agent=p5js_agent, query)
        opt Query references p5js skill
            P5Agent->>SkillTools: load_skill("p5js") / load_skill_resource("references/animation.md")
            SkillTools-->>P5Agent: Skill guidelines, motion vocabulary, and code templates
        end
        P5Agent-->>RootAgent: Return complete, 60fps ```p5js``` code block & visual explanation
    end

    RootAgent-->>Runner: Stream cohesive response (Explanation + ```p5js``` block)
    Runner-->>AgentOrchestrator: Yield event stream (partial chunks, thoughts, tool actions)
    AgentOrchestrator-->>Controller: Yield SSE events (status, thought, chunk, done)
    Controller-->>UI: Live-stream events (data: {"status": "..."}, {"thought": "..."}, {"chunk": "..."})
    UI->>UI: ThoughtAccordion renders live brain indicator, status notifications & expandable thought stream
    UI->>UI: P5Renderer debounces stream, mounts sandbox iframe (#09090b), renders 60fps sketch with transport/copy/fullscreen controls
    opt User clicks "Open in Animation Studio ↗"
        UI->>Store: setActiveAnimation({ code, title, groundedPage, sourceDocId }) + setAnimationStudioOpen(true)
        Store-->>UI: Mounts AnimationStudioWindow at viewport bottom dock (z-30)
        UI->>UI: Renders split layout (8-col simulation canvas + 4-col parameter playground)
        User->>UI: Adjusts sliders (Prior / Evidence / Likelihood) or playback speed (0.5x / 1x / 2x)
        UI->>UI: Live calculation of Bayes formula & updates iframe canvas parameters
    end
    Controller->>DB: Save Assistant message to PostgreSQL
    Controller-->>UI: SSE Done (data: {"assistant_message": ..., "sources": ...})
````

### 4.1 On-Demand Interactive Animation Studio Window Lifecycle

1. **Trigger**:
   - In `ChatMessageList`, any message containing a p5.js block or full HTML simulation displays an **"Interactive Concept Simulation"** banner with an **"Open in Animation Studio ↗"** button.
   - Alternatively, clicking the studio button in `P5Renderer`'s controls or inline canvas overlay directly triggers the studio.
2. **State Transition**:
   - Updates `useAppStore`:
     - `activeAnimation`: Holds the clean executable code, parsed simulation title, grounded page number, and source document ID.
     - `animationStudioOpen: true`.
3. **Viewport Mounting**:
   - `AnimationStudioWindow` mounts within `MainDashboard`'s main document viewport at `bottom-3 left-4 right-4 md:left-6 md:right-6 z-30`.
   - Floats above the PDF/Markdown reader with a glassmorphic aesthetic (`backdrop-blur-xl`, `border-[#fa5d19]/25`, `rounded-2xl`).
4. **Interaction & Playground**:
   - Header provides `0.5x / 1x / 2x` speed toggles, simulation replay, code view toggle, fullscreen mode, and dock/minimize.
   - Grounded page badge allows one-click jumping back to the referenced section in the PDF reader.
   - Parameter sliders dynamically update variables and re-compute formula results in real-time.
   - "Collapse to Chat" minimizes the window and refocuses the AI chat drawer.

---

## 4.2 PDF Notes Generation Lifecycle

When the user asks for "study notes", "revision notes", "PDF export", or "study guide", the system runs the following flow:

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant UI as Chat Panel (ChatMessageList)
    participant Controller as Chat Controller (/api/chat)
    participant Orchestrator as ADK Orchestrator
    participant Root as Root Coordinator Agent
    participant NotesAgent as PDF Notes Agent (pdf_notes_agent via AgentTool)
    participant Generator as pdf_generator.py (Playwright in-memory)

    User->>UI: "Create study notes on Neural Networks in PDF"
    UI->>Controller: POST /api/chat/sessions/{id}/messages
    Controller->>Orchestrator: execute_turn_stream(session, message, user_id, db)
    Orchestrator->>Root: run_async → Root detects PDF notes intent

    Root->>NotesAgent: Invoke AgentTool(agent=pdf_notes_agent, query)
    NotesAgent->>NotesAgent: retrieve_document_context() — fetch relevant RAG chunks
    NotesAgent->>NotesAgent: Synthesize full semantic HTML body
    Note over NotesAgent: exec-summary, key-concept blocks, callouts,<br/>tables, code blocks, review questions

    NotesAgent->>NotesAgent: create_pdf_note(title, html_content, summary, tool_context)
    NotesAgent->>Generator: generate_pdf_notes(title, html_body)
    Generator->>Generator: Playwright async_playwright() → chromium.launch(headless=True)
    Generator->>Generator: page.set_content(full_html, wait_until="networkidle")
    Generator->>Generator: page.pdf(format="A4", print_background=True) → in-memory bytes
    Generator-->>NotesAgent: (pdf_bytes, filename) — ZERO disk writes

    NotesAgent->>NotesAgent: base64.b64encode(pdf_bytes) → tool_context.state["generated_pdf"]
    NotesAgent-->>Root: Return {status, title, filename, size_bytes, summary}

    Root-->>Orchestrator: Final assistant response summary
    Orchestrator-->>Controller: SSE chunks + final event {type: "done", text, sources, generated_pdf}
    Controller->>Controller: Save assistant message (with connection timeout resilience)
    Controller-->>UI: SSE Done with final_payload.generated_pdf

    UI->>UI: Receive generated_pdf with in-memory base64 data
    UI->>UI: Render PDF Ready Download Card (title, size KB, Download + Open in Browser)

    opt User clicks Download PDF
        UI->>UI: Convert base64 → Blob("application/pdf")
        UI->>User: Trigger direct browser download (a.download) — instant save!
    end

    opt User clicks Open in Browser
        UI->>UI: Convert base64 → Blob → URL.createObjectURL(blob)
        UI->>User: window.open(blobUrl, '_blank') — immediate preview!
    end
```

### 4.2.1 PDF Notes Tool Flow

1. **Intent Detection**: Root agent identifies PDF notes intent via keyword triggers in the prompt (`generate notes`, `study guide`, `revision notes`, `export notes to PDF`, etc.).
2. **RAG Context Retrieval**: `pdf_notes_agent` calls `retrieve_document_context` to pull relevant document chunks for grounded note generation.
3. **HTML Synthesis**: The LLM synthesizes a comprehensive semantic HTML body including:
   - `.exec-summary` — executive overview block
   - `.key-concept` — highlighted key definition blocks
   - `.callout.tip / .note / .warning / .formula / .important` — structured callout boxes
   - `<table>` — comparison or data tables
   - `<pre><code>` — code / pseudocode / formula blocks
   - `.review-questions` — end-of-notes self-assessment questions
4. **Playwright In-Memory Rendering**: `pdf_generator.py` wraps the HTML body in a full premium print document with Google Fonts, `@page` A4 rules, print-color-adjust, page-break utilities, and footer branding. Playwright's headless Chromium renders it directly to in-memory bytes with zero disk storage.
5. **Direct Client Delivery**: The PDF bytes are base64-encoded and attached to the SSE stream `final_payload.generated_pdf` (with title, filename, size, and summary).
6. **Frontend Card & Instant Download**: `ChatMessageList.tsx` receives `msg.generated_pdf` and renders an emerald **PDF Ready Card** with two instant actions:
   - **Download PDF**: Decodes the base64 string into a client-side `Blob("application/pdf")` and triggers an immediate file save to the user's computer.
   - **Open in Browser**: Converts the `Blob` into an ephemeral `URL.createObjectURL(blob)` and opens it in a new browser tab for immediate reading or printing.

---

## 5. PDF Page Rendering and Virtualization Lifecycle

> **Loading**: pdf.js reads `GET /api/books/{id}/content?v={contentHash}` in byte ranges from the
> backend's disk cache. **Single page**: the previous and next page are rendered in advance.
> **Continuous**: pages within 1500px of the scroll container are rendered, others are released.
> At most two pages render at a time, the one nearest the middle of the view first.
> **Zoom** scales the existing canvas and text layer at once; the sharp render follows 180 ms later.
> Where the details below differ, this summary applies.

Describes the rendering pipeline from PDF load to page display, including the virtualization and memory eviction strategies.

### Page Layer Stack (z-index order, bottom to top)

| z-index | Element                        | Purpose                                                                               |
| ------- | ------------------------------ | ------------------------------------------------------------------------------------- |
| 0       | `<canvas>` (PDF canvas)        | Rasterized PDF page via `page.render()`                                               |
| 5       | `<div class="textLayer">`      | Transparent, selectable text spans from `pdfjsLib.TextLayer`                          |
| 10      | `<svg>` (SVG annotation layer) | Permanent ink strokes, shapes, and highlights (`pointerEvents: none`)                 |
| 20      | `<canvas>` (ink canvas)        | Live drawing preview — shown only during `ink`/`highlight` tool modes                 |
| 30      | `<div>` (interactive overlay)  | Captures pointer events for all annotation tools; `pointer-events: none` in view mode |
| 40–60   | Annotation UI elements         | Sticky note pins, delete bars, note popups, selection action bar                      |

### Key Invariants

- Annotation layers (SVG overlay, interactive div) are **independent** from the PDF canvas and never cause canvas re-renders.
- The **text layer** is rendered in a **separate, independent `useEffect`** from the canvas effect — text layer updates never trigger canvas re-renders and vice versa.
- `PDFPageItem` is wrapped in `React.memo`; toolbar color/tool changes do **not** re-render any page canvas.
- The `activeRenderTasks` and `activeTextTasks` module-level maps ensure at most **one active task per page** for each layer type.
- Spacer `div`s use real heights from `pageSizeCache` (populated via `onPageSizeChange` callback) or fall back to A4 estimates, preventing scroll position drift.
- Thumbnail rendering is deferred via `requestIdleCallback` so it never competes with main page rendering.
- pdf.js loads only the byte ranges it needs (`disableAutoFetch`, `disableStream`); `PDFReader` itself is a lazy chunk, so pdf.js is not part of the startup bundle.
- Page changes update the store and `localStorage` immediately; the `PATCH /api/books/{id}/progress` for a page change waits for 4 s of no further changes (600 ms for annotations), and pending saves are flushed on `visibilitychange` → hidden and `pagehide`.
- Find-bar matches are drawn in a layer under the text layer (`z-index: 4`) and measured in percentages, so zoom does not move them; pages without a search receive one shared empty `searchHits` array so they keep their `React.memo` equality.
- Selections and highlights are measured on text nodes and kept in percent of the page. Never store viewport coordinates or use `getClientRects()` of a whole selection: scrolling makes the first stale, and the second includes the `<br>`s at the top of the page.
- Every zoom gesture goes through `zoomTo(zoom, focus)` in `PDFReader`: at most one step per frame, with page size and scroll position changed in that same frame (`flushSync`) so that `focus` stays put. The browser's own zoom is kept out by a non-passive `wheel` listener and by `touch-action: pan-x pan-y` on `.pdf-reader-root`.
- **Lock zoom** (`viewLocked`): `zoomTo` returns early, the scroll container is `overflow-x: hidden`, and a scroll listener restores `lockedLeft`, because the browser still scrolls a hidden axis itself when a text selection is dragged to the edge. The listener rests while a search match is active. `lockedLeft` scales with `containerWidth`, so turning the phone keeps the same spot. Two fingers scroll up and down through the pinch handler.
- Lines and arrows store their direction: they run from (`x`, `y`) by (`width`, `height`), which can be negative. `shapeEnds` in `lib/eraser.ts` gives both ends to the drawing and the eraser. Arrows without `directed` are older and drawn level.
- Pages are centred with `mx-auto`, not `items-center`, so that a zoomed page can be scrolled to its left edge.
- Internal links (`.pdf-link`, `z-index: 6`) are rendered only in Navigate mode, so drawing tools still reach the page.
- DPR is dynamically managed by `computeAdaptiveDPR`: mobile devices with high-DPI screens render at full native DPR (up to 3.0–3.5) when scaled down for crisp text legibility, tapering gracefully as zoom increases to stay strictly within the 4096px dimension and 12MP hardware memory cap.
- Resolution changes (`matchMedia` dppx listener) and container width updates trigger crisp re-renders automatically without lag or layout thrashing.
- In **annotation** modes (ink, shape, highlight, eraser, note, textbox), the overlay has `pointer-events: auto` and `user-select: none` to capture all drawing interactions.

### Rendering Flow Summary

1. PDF loaded → `pdfjsLib.getDocument` (Web Worker thread)
2. Continuous mode: compute window `[currentPage-5, currentPage+5]` (PRELOAD_WINDOW=5) to keep adjacent pages mounted and prevent unmount/remount thrashing during continuous scrolling
3. Pages in window → mount `PDFPageItem`; pages outside → height-preserving spacer div
4. `IntersectionObserver` (rootMargin=1000px) triggers **canvas render** when page enters margin
5. `IntersectionObserver` (same observer) triggers **text layer render** when page enters margin
6. `IntersectionObserver` clears canvas + zeros dimensions + evicts text layer DOM when page exits margin
7. Each render cancels the previous `RenderTask` / `TextLayer` for that page before starting a new one
8. Thumbnails rendered at scale 0.2 via `requestIdleCallback`, canvas released immediately after `toDataURL`
9. `PDFPageItem` reports exact rendered dimensions to `PDFReader` via `onPageSizeChange` → `pageSizeCache`
10. Programmatic scroll loop prevention: User scrolling continuous reading updates `currentPage` without firing competing programmatic smooth-scroll interruptions.
11. **Last Read Page Restoration**: When opening any PDF, `selectBook` checks `syncData.books[id].currentPage`, `book.currentPage`, and synchronous `localStorage` fallback. On mount, `PDFReader` suppresses scroll spy with programmatic scroll-lock (`isScrollingProgrammatically = true`), queries the target page container or height-preserving spacer, and performs an instant jump (`behavior: 'auto'`) directly to the last read page before re-engaging the scroll spy.

### 5.1 Last Read Page Restoration Flow

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Sidebar as DocumentSidebar
    participant Store as Zustand Store (selectBook)
    participant Reader as PDFReader
    participant DOM as Page Containers / Spacers

    User->>Sidebar: Click PDF document
    Sidebar->>Store: selectBook(bookId)
    Store->>Store: Flush prevBookId current page to localStorage
    Store->>Store: Resolve target page: syncData -> bookObj -> localStorage -> default(1)
    Store->>Store: set({ activeBookBytes, activeBookPage: targetPage })
    Store->>Reader: Mount with currentPage = targetPage

    Reader->>Reader: pdfjsLib.getDocument() loads PDF
    Reader->>Reader: setPdf(doc), setTotalPages(doc.numPages), setLoading(false)
    Reader->>DOM: Mount pages in window [targetPage-5, targetPage+5] + Spacers
    Reader->>Reader: Set isScrollingProgrammatically = true (suppress scroll spy)
    Reader->>DOM: querySelector(`[data-page-number="${targetPage}"]`)
    Reader->>DOM: scrollTo({ top: targetScrollTop - 16, behavior: 'auto' })
    Note over Reader,DOM: Instant jump directly to last read page without flickering to page 1
    Reader->>Reader: Release scroll-lock (isScrollingProgrammatically = false)
    Note over Reader: Normal scroll spy resumes for subsequent user reading gestures
```

---

## 6. Agent-Generated Notes & Google Drive Document-Grouped Storage Flow

When the AI agent generates study notes via the `pdf_notes_agent`, the document is automatically compiled in memory and organized directly into the user's Google Drive inside a folder named after the document.

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Frontend as Frontend (ChatDrawer / ChatMessageList)
    participant ChatCtrl as Chat Controller (FastAPI)
    participant Orchestrator as ADK Orchestrator
    participant NotesAgent as pdf_notes_agent & create_pdf_note
    participant Playwright as Playwright Chromium
    participant Drive as Google Drive Service & API
    participant DriveCloud as User's Google Drive

    User->>Frontend: "Generate PDF study notes for this document"
    Frontend->>ChatCtrl: POST /api/chat/sessions/{id}/messages (SSE)
    ChatCtrl->>ChatCtrl: Lookup Document.filename from session.scope_id
    ChatCtrl->>Orchestrator: execute_turn_stream(access_token, document_name)
    Orchestrator->>NotesAgent: Delegate note generation
    NotesAgent->>Playwright: generate_pdf_notes(title, html_body)
    Playwright-->>NotesAgent: Return in-memory raw pdf_bytes & filename

    alt Google Drive Access Token Present
        NotesAgent->>Drive: ensure_folder_path(["Cloud PDF Reader Notes", "<Clean Document Name>"])
        Drive->>DriveCloud: Find or create "Cloud PDF Reader Notes"
        Drive->>DriveCloud: Find or create "<Clean Document Name>" folder
        Drive-->>NotesAgent: Return doc_folder_id
        NotesAgent->>Drive: upload_pdf_file(pdf_bytes, parent=doc_folder_id)
        Drive->>DriveCloud: Multipart upload PDF to document folder
        Drive-->>NotesAgent: Return file_id & webViewLink
    end

    NotesAgent->>Orchestrator: Set state["generated_pdf"] with Drive metadata
    Orchestrator-->>ChatCtrl: Stream "done" event with generated_pdf payload
    ChatCtrl-->>Frontend: SSE final_payload (data, filename, drive_saved, drive_folder_name, drive_web_link)
    Frontend->>User: Render PDF Notes Card with "Saved in Google Drive: <DocName>", "Download", & "Drive" link
```

---

## 7. AI Notes Segregation & Sidebar Notes Tab Retrieval Flow

AI-generated note PDFs are filtered out of the general `Files` library and rendered under the sidebar's **Notes** tab organized by document folder.

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Sidebar as DocumentSidebar (Notes Tab)
    participant Store as Zustand Store
    participant NotesRouter as Notes Router (GET /api/notes/drive)
    participant BooksRouter as Books Router (GET /api/books)
    participant DriveSvc as GoogleDriveService
    participant Drive as Google Drive API

    Note over BooksRouter,Drive: General Documents Exclusion
    User->>Sidebar: View "Files" Tab
    Sidebar->>Store: loadLibrary()
    Store->>BooksRouter: GET /api/books
    BooksRouter->>DriveSvc: list_pdf_files(token) & get_notes_folder_ids(token)
    DriveSvc->>Drive: Find "Cloud PDF Reader Notes" & subfolders
    Drive-->>DriveSvc: Return notes_folder_ids
    BooksRouter->>BooksRouter: Filter OUT any PDF whose parents intersect notes_folder_ids
    BooksRouter-->>Store: Return books (only primary user reading documents)
    Store-->>Sidebar: Render cleanly filtered Files list

    Note over Sidebar,NotesRouter: Notes Tab Grouped Document Retrieval
    User->>Sidebar: Click "Notes" Tab
    Sidebar->>Store: loadDriveNotes()
    Store->>NotesRouter: GET /api/notes/drive
    NotesRouter->>DriveSvc: list_drive_notes_by_document(token)
    DriveSvc->>Drive: Query folders under "Cloud PDF Reader Notes"
    Drive-->>DriveSvc: Document folders [<Doc 1>, <Doc 2>]
    loop For each document folder
        DriveSvc->>Drive: list_pdf_files(folder_id)
        Drive-->>DriveSvc: Note PDF files
    end
    DriveSvc-->>NotesRouter: Grouped list [{ folder_id, document_name, notes: [...] }]
    NotesRouter-->>Store: DocumentNotesGroup[]
    Store-->>Sidebar: Render accordion with document folders & note files
    User->>Sidebar: Click note file
    Sidebar->>Store: selectBook(note.id) -> View in PDFReader
```

---

## 8. Modular ASCII Book Loading & Micro-Icon Component Flow

The page-flipping loading effect runs an 8-frame sequential state loop derived from `frontend/book.txt`, consumed as either an expansive loader (`BookLoader`) or a scalable vector icon (`BookAsciiIcon`).

```mermaid
stateDiagram-v2
    [*] --> Frame0_Rest: Mount / Initialize

    state "8-Frame Page Turn Cycle (Speed: 65ms - 160ms)" as FlipCycle {
        Frame0_Rest: Frame 0 (Flat Open Book)
        Frame1_Peel: Frame 1 (Right Edge Curl & Lift)
        Frame2_Arc35: Frame 2 (Page Arcs to 35 deg)
        Frame3_Steep65: Frame 3 (Page Tilts Near Spine 65 deg)
        Frame4_Vertical90: Frame 4 (Vertical at Apex 90 deg)
        Frame5_LeanLeft115: Frame 5 (Crosses Spine to Left 115 deg)
        Frame6_Landing145: Frame 6 (Landing on Left Stack 145 deg)
        Frame7_Settle: Frame 7 (Flutter & Surface Contact)

        Frame0_Rest --> Frame1_Peel: Interval Tick (RTL)
        Frame1_Peel --> Frame2_Arc35
        Frame2_Arc35 --> Frame3_Steep65
        Frame3_Steep65 --> Frame4_Vertical90
        Frame4_Vertical90 --> Frame5_LeanLeft115
        Frame5_LeanLeft115 --> Frame6_Landing145
        Frame6_Landing145 --> Frame7_Settle
        Frame7_Settle --> Frame0_Rest: Loop
    }

    state "Consumer Presentation Modes" as Consumers {
        state "BookLoader (Full Loader)" as LoaderView {
            LoaderDOM: Monospace <pre> with font-scaling
            GlowFX: Radial Ambient Backdrop Glow
            StatusFX: Status Title + Subtext + Progress Bar
        }

        state "BookAsciiIcon (Micro Icon)" as IconView {
            SVGWrap: SVG viewBox '0 0 410 260'
            CharText: <text> and <tspan> with letter-spacing
            InheritColor: fill='currentColor' (Responsive to Tailwind)
        }
    }

    FlipCycle --> LoaderView: size in ['xs'..'fullscreen'], text, subtext
    FlipCycle --> IconView: size in [14..32+], embedded in Buttons / Badges
```

---

## 9. PDF Reader View Mode & Preference Persistence Flow

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Toolbar as PDFReader Toolbar
    participant State as isContinuous State
    participant Storage as Browser localStorage
    participant View as Document Viewer (PDFPageItem)

    Note over State,Storage: Initialization on Document Mount
    State->>Storage: localStorage.getItem('cloudreader_is_continuous')
    alt No preference stored
        Storage-->>State: null
        State->>State: Default to false (Single Page Mode)
    else Saved preference exists
        Storage-->>State: "true" or "false"
        State->>State: Rehydrate saved preference
    end
    State->>View: Render single PDFPageItem(currentPage) or virtualized continuous stack

    Note over User,Storage: User Toggles Scroll Mode
    User->>Toolbar: Click Scroll Mode button
    Toolbar->>State: handleToggleContinuous()
    State->>State: Invert isContinuous (false <-> true)
    State->>Storage: localStorage.setItem('cloudreader_is_continuous', String(next))
    alt Switched to Continuous (true)
        State->>View: Re-render virtualized scroll stack
        State->>View: scrollToPage(currentPage, 'auto')
    else Switched to Single Page (false)
        State->>View: Render single PDFPageItem(currentPage)
        State->>View: container.scrollTop = 0
    end
```

---

## 10. Working without the backend

The store's `connection` says where data comes from: `server` (backend), `drive` (the browser calls Google Drive) or `local` (this device only). The functions in `lib/api.ts` pick the route; components only read `connection`.

```mermaid
stateDiagram-v2
    [*] --> server: /api/auth/me answers
    [*] --> local: backend does not answer (stored library shown, or sign-in)
    server --> local: request without an answer, /api/health fails twice
    local --> drive: valid Google access, Drive reachable
    local --> drive: user presses Connect Google Drive (GIS window)
    drive --> local: access expired (about 1 h) or no internet
    drive --> server: /api/health and session are fine
    local --> server: /api/health and session are fine
```

Checks run every 30 s while not on `server` or while changes are unsaved, and on `online` and when the app becomes visible.

```mermaid
sequenceDiagram
    participant UI as Reader
    participant Store as Store
    participant Device as IndexedDB (localStore)
    participant Target as Backend or Google Drive

    UI->>Store: updateBookStats(change)
    Note over Store: pending: base = last version in step with Drive, mine = now
    Store->>Device: savePending() (first, always)
    alt connection is local
        Store-->>UI: unsavedIds → "kept on this device"
    else server
        Store->>Target: PATCH /api/books/id/progress
    else drive
        Store->>Target: read sync file → mergeProgress(base, mine, stored) → write
    end
    Target-->>Store: saved
    Store->>Device: deletePending()
```

- `loadLibrary` lays pending changes over what it fetched (same merge) and then sends them.
- A pending change carries its owner's email and is never written into another account. Signing out clears the device and asks first if something is unsaved.
- Writes to the sync file change one document's entry and keep everything else, including entries this version cannot read. Keep `lib/drive.ts` and `google_drive_service.py` / `library_service.py` in step.
- An open PDF that still loads ranges from the backend is reopened from Drive or the device (`reopenBook`).
- Documents deleted in `drive` mode keep their old index entries in the backend's database.
