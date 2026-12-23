# Project Description: Cloud PDF Reader

## Overview

**Cloud PDF Reader** is a full-stack, cloud-synchronized PDF reading, annotation, and intelligent retrieval-augmented generation (RAG) platform. The application allows users to read PDF documents, perform rich multi-layered annotations, synchronize documents and reading states seamlessly across devices via Google Drive, and interact with books using an AI-powered conversational assistant equipped with semantic search, citations, and interactive animations.

---

## Key Features & Capabilities

### 1. Cloud Storage & Google Drive Synchronization

- **Google OAuth 2.0 & 15-Day Persistent Session Management**:
  - Secure user authentication with Google Identity, offline refresh token capture, and a **15-day persistent session** (`1,296,000` seconds) backed by Redis and signed HS256 JWT tokens.
  - **Sliding Inactivity Window**: Active requests touch and extend the 15-day TTL in Redis.
  - **Transparent Background Token Refresh**: The authentication middleware monitors the 1-hour Google access token expiration timestamp (embedded in both Redis and JWT claims via `access_token_expires_at`). Expired tokens are refreshed automatically in the background using `refresh_token` without user re-authentication.
  - **Graceful Error Translation**: Google Drive 401 unauthenticated errors are surfaced as HTTP 401 rather than 500 server crashes, ensuring clean frontend interceptor redirects if credentials are explicitly revoked by the user.
- **Drive Integration**: Files and book metadata are synchronized directly with user storage (`drive.file` scope).
- **Directory & Folder Management**: Organizing PDFs into directories, virtual paths, and cloud folders.

### 2. PDF Reader & Rich Annotation Engine

- **PDF.js Engine & Reading Modes**:
  - **Single Page Mode as Default**: The reader defaults to focused Single Page view, optimizing rendering resources and reducing initial paint overhead.
  - **Switchable Continuous Scroll**: Users can toggle between Single Page and Continuous Scroll with virtualization via the toolbar icon.
  - **Persistent User Preference (`cloudreader_is_continuous`)**: Toggling scroll mode automatically writes the preference to `localStorage`, persisting user view choices across sessions and document changes.
  - Continuous smooth scrolling, thumbnail navigation, responsive zoom, jumping to pages, and dark/sepia reading modes.
  - **Find in Document** (`Ctrl/⌘+F` or the toolbar search button): a floating find bar searches the whole PDF page by page (`src/lib/pdfSearch.ts`), debounced and cancelled with an `AbortController` as the query changes. The match count grows while pages are scanned, Enter / Shift+Enter step through matches, and the first match at or after the current page is selected. Each page draws its own matches as `.pdf-search-mark` boxes measured on its text layer and scrolls the active one into view.
  - **Contents & Links**: the sidebar has *Pages* (thumbnails) and *Contents* (the PDF outline) tabs. Outline entries and internal links on a page (shown in Navigate mode) resolve their destination with `resolveDestPage` and jump to it; external links open in a new tab.
  - **Separate highlight colour**: highlights (freehand and from a text selection) keep their own colour (`hlColor`); the palette edits the highlight colour while the Highlight tool is active, and the pen/shape/text colour otherwise.
- **Performance Optimizations**:
  - **Library Home** (`components/library/LibraryHome.tsx`): the landing screen while no book is open. Drive folders appear as coloured folder cards with document sheets peeking out, on a grid-paper background, with a "Keep reading" shortcut, a **+** menu (upload, new folder) and a floating pill nav (Calendar, Library, Search, Upload, AI chat, account). An opened folder (`library/FolderView.tsx`) shows the folder name large on a wash of its colour, a shelf of covers sorted by last read, filter tabs (All, Reading, Not started, Finished) and the document list, where each document's menu indexes, moves, takes out of the folder or deletes it; the folder menu renames or deletes the folder. The reader's back button returns to that folder through the store's `closeBook()`. Optional transparent PNGs go in `frontend/public/library/`.
  - **Code Splitting**: `App.tsx` lazy-loads `SignInScreen` and `MainDashboard`; the dashboard lazy-loads `PDFReader` (pdf.js), `MarkdownReader` (mounted the first time the Markdown or Split view is shown, then kept), `CommandPalette` (mounted for its ⌘K shortcut, loaded after first paint), and mounts `ChatDrawer` and `AnimationStudioWindow` only while open. `ChatMessageList` lazy-loads `AnimationPlayer`/`P5Renderer`, so p5 (~1.2 MB) downloads only for a message with an animation. Vite puts React and Motion in their own long-cached chunks. Startup JavaScript is ~400 kB (~130 kB gzipped), down from 2.4 MB.
  - **Range-only PDF loading**: `getDocument` uses `disableAutoFetch` and `disableStream`, so pdf.js requests only the byte ranges of the pages being read (the backend serves the PDF with Range support) instead of downloading the whole book in the background.
  - **Selective store subscriptions**: every component reads the Zustand store through a `useShallow` selector, so closed drawers and modals no longer re-render on unrelated store updates (page turns, sync, indexing polls).
  - **Batched progress sync**: page turns are written to `localStorage` at once and synced to Drive after 4 s without another change (annotations after 600 ms; a save due sooner is never pushed back). Pending saves are flushed when the tab is hidden or closed (`flushPendingSaves`).
  - **Page Virtualization**: In continuous scroll mode, only the current page ±2 pages are mounted in the DOM. All other pages are represented by height-preserving spacer `div`s, preventing thousands of canvas elements from being created for large PDFs.
  - **Canvas Eviction**: When a page scrolls outside the virtualization window, its canvas backing store is cleared and its dimensions zeroed to release GPU/CPU memory immediately.
  - **Dynamic Adaptive DPI & Zoom-Aware Resolution**:
    - Replaced static 1.5 DPR mobile cap with `computeAdaptiveDPR(displayScale, zoom, cssW, cssH)`.
    - Modern smartphones/tablets with high pixel densities (Retina/OLED, 2.5x–3.5x DPR) render at full native device resolution, eliminating blurry, illegible text when scaled down to mobile viewports.
    - Intelligently tapers DPR down at higher zoom levels (e.g. 1.75x–2.0x at 200%+ zoom) where glyphs already span many CSS pixels, maintaining peak sharpness while strictly enforcing hardware canvas limits (max 4096px per dimension and 12MP memory budget).
    - Enables high-quality canvas context anti-aliasing (`imageSmoothingEnabled = true`, `imageSmoothingQuality = 'high'`).
    - Device resolution change listeners (`resolution: ...dppx`) automatically re-render canvases when dragged between displays or upon browser zoom changes.
    - A page zoomed wider than the screen can be scrolled to both edges: pages are centred with auto margins (`mx-auto`), which become 0 when the page overflows, not with `items-center`, which would put the left part out of reach.
    - **Zoom gestures**: Ctrl + mouse wheel, trackpad pinch and two-finger pinch zoom the PDF (30–300%) and not the browser window. The spot under the cursor or between the fingers stays in place, and the page moves along with the fingers. Pinch is off while a drawing tool (highlighter, pen, eraser, shapes) is in use. Double-tap toggles between fit-to-width (100%) and reading zoom (160%).
    - **Lock zoom** (tool pill → **More**): keeps the zoom and the sideways position, so the page only moves up and down, in every tool. Pinch, Ctrl + wheel, double-tap and the zoom buttons do nothing while it is on, and a small lock on the **More** button shows it. A search match that is out of sight at the sides is still shown; the view goes back once the search closes. The lock ends when the document is closed.
  - **RenderTask Management**: A module-level `Map` tracks active PDF.js `RenderTask` instances per page. Any in-flight render is cancelled before a new one starts, preventing duplicate rendering loops on zoom/scroll.
  - **React.memo**: `PDFPageItem` is wrapped in `React.memo` and all annotation callbacks are stabilised with `useCallback`, so toolbar state changes (color, tool mode) do not trigger canvas re-renders.
  - **Debounced ResizeObserver**: Container width changes only propagate (and trigger re-renders) after 150ms of resize inactivity and only if the width changed by more than 5px.
  - **Idle-Scheduled Thumbnails**: Thumbnail rendering in `ThumbnailSidebar` is deferred via `requestIdleCallback` (with a `setTimeout` polyfill) so thumbnails never compete with main page rendering bandwidth.
- **Native Text Layer (PDF.js v5 `TextLayer`)**:
  - Each visible page renders an invisible, selectable text layer (`<div class="textLayer">`) aligned pixel-precisely over the canvas using CSS transforms (`--scale-factor`, `--total-scale-factor`).
  - Text is 100% selectable and copy/paste-able (Ctrl+C / Cmd+C) just like Chrome/Edge native PDF viewers.
  - **Zero Visual Ghosting / Text Overlay**: Both unselected and selected text glyphs strictly enforce `color: transparent !important;` and `-webkit-text-fill-color: transparent !important;` alongside `text-shadow: none !important;`. This ensures only the native selection highlight box appears over the crisp canvas text, preventing any blurry duplicate or color-inverted ghost text overlays.
  - **Dark Mode Selection Compatibility**: High-contrast, theme-appropriate selection tints (`rgba(0, 102, 255, 0.3)` in light mode, `rgba(96, 165, 250, 0.45)` in dark mode) without applying CSS filters to the text layer DOM node, preserving exact subpixel alignment.
  - Text layer lifecycle mirrors canvas lifecycle: rendered when visible, cancelled and evicted when the page leaves the viewport window, re-rendered on zoom or resize.
  - The text layer runs in a **separate, independent effect** from canvas rendering — text layer updates never cause canvas re-renders.
  - The interactive overlay is set to `pointer-events: none` in **view** mode so mouse/touch events reach the text layer for native selection, and `pointer-events: auto` in all drawing/annotation modes.
  - **Selection guard** (`guardSelection` in `lib/textSelection.ts`): while text is being selected, an empty `.endOfContent` block behind the text catches the mouse between lines and in the margins, as in pdf.js's own viewer. Without it the browser jumps to far-away text and selects most of the page. Links let the mouse through during the drag.
- **Floating Text-Selection Action Bar (Desktop & Mobile Touch Supported)**:
  - When text is selected in view mode (via mouse drag on desktop or touch long-press & handle adjustment on mobile), a sleek dark pill action bar appears relative to the selection with three actions:
    - **✦ Highlight**: Stores a `Highlight` with one rectangle per selected line (`rects`), its bounding box and the selected text, all in percent of the page. A selection over several pages becomes one highlight per page.
    - **⌘ Copy**: Writes the selected text to the system clipboard (with fallback for mobile WebViews).
    - **✎ Note**: Opens a sticky-note popup pre-filled with the selected text. The popup has isolated `pointer-events: auto` and event propagation guards, supporting mouse/touch clicks (Save, Cancel, Close) and keyboard shortcuts (`Ctrl/Cmd + Enter` to save, `Esc` to cancel) in view mode.
  - **Mobile Touch Selection Tracking**:
    - Listens to global `selectionchange` on `document` (debounced by 150ms) as well as window `touchend`/`mouseup` to immediately track mobile touch pin drags and long-press selections.
    - Double-tap zoom on the reader container ignores taps within the text layer, ensuring double-tap word selection on mobile is never intercepted or interrupted by zoom resets.
    - Coarse pointer (`@media (pointer: coarse)`) styling ensures generous >= 36px touch targets on mobile touchscreens.
    - `onPointerDown` stopPropagation & preventDefault prevents mobile browsers from collapsing the text selection before action bar buttons fire.
    - The bar sits above the first selected line, else below the last one, else over the selection. It follows scrolling and zooming, and stays inside the visible part of the page and clear of the tool pill. A selection over several pages shows one bar, on the page where it ended.
    - Selections are measured by `readSelection` (`lib/textSelection.ts`) on text nodes only: the `<br>`s of the pdf.js text layer lie at the top of the page and must not count. The result is kept in percent, so scrolling before pressing Highlight does not move the highlight.
    - Highlight SVG elements in view mode set `pointerEvents: 'none'`, preventing existing highlights from blocking subsequent text selection underneath.
  - The bar dismisses automatically when the tool mode changes, when an action is executed, or whenever the selection collapses/clears via global `selectionchange`.
- **Rich Annotation Layer**:
  - Freehand ink & highlighter with configurable width, color, and opacity. A stroke stores the page width it was drawn at (`pageWidth`), so it covers the same text at every zoom and screen size.
  - Precision geometrical shapes (rectangles, ellipses, lines, arrows). Lines and arrows run from where the drag starts to where it ends, in any direction, including exactly level or upright. Arrows saved before this (without `directed`) are still drawn level.
  - Sticky notes, text boxes, and marginal commentary.
  - Text selection highlights with attached note cards and exact text capture.
  - **Eraser** (own button in the tool pill, geometry in `lib/eraser.ts`): works on pen and highlighter strokes, text highlights and shapes. Text boxes and notes keep their own delete buttons. The button opens a menu with two types; the choice is kept in `localStorage` (`cloudreader_eraser_mode`).
    - **Stroke eraser**: removes everything it touches as a whole. A shape counts as touched on its outline, not inside it.
    - **Partial eraser**: removes only the part under it. Strokes are split; a line becomes shorter lines, an arrow a line and an arrow; rectangles and circles become open outlines, saved as pen strokes; text highlights lose the touched part of each line, and their stored text follows.
    - The page shows the result while dragging; it is saved once, on release.
  - **Robust Annotation Lifecycle & ID Integrity**: All annotations (highlights, notes, ink strokes, shapes, text boxes) are guaranteed unique cryptographic/timestamp-based IDs (`note-...`, `hl-...`, etc.) and ISO timestamps on creation. Legacy/unindexed annotations are automatically sanitized with stable fallback keys upon hydration, preventing accidental batch deletion of notes and eliminating "Invalid Date" displays.
  - **Annotation Deep-Linking & Jump-to-Note**: Clicking any annotation or note in the `AnnotationPanel` immediately smooth-scrolls continuous reading view to the target page and opens the dedicated note card.
- **Optimized Continuous Scroll & Dynamic Virtualization**:
  - `PRELOAD_WINDOW` expanded to 5 pages, preventing adjacent pages from unmounting and remounting during normal scrolling gestures.
  - Removed container-level CSS `scroll-smooth` which fought with browser scroll momentum and caused jerky pauses.
  - Eliminated programmatic auto-scroll feedback loops: user continuous scrolling updates `currentPage` in the state and header without re-triggering programmatic scroll animations.
- **Page Size Cache**: `PDFPageItem` reports its exact rendered dimensions to `PDFReader` via `onPageSizeChange`, populating a `pageSizeCache` ref. Virtualized spacer divs use these exact heights instead of A4 estimates, eliminating layout shifts when scrolling through previously-rendered pages.
- **Reader chrome: one bar, one pill**:
  - **Works without the backend**: only AI features (chat, indexing, search inside documents, text view) need it. When it does not answer, the browser uses Google Drive directly (`lib/drive.ts`, same files and same `cloud_pdf_reader_sync.json` as the backend); without Google access or internet it works with what is on the device. It returns to the backend by itself. See FLOW.md §10.
    - `lib/connection.ts` (mode and health check), `lib/googleAccess.ts` (Google Identity Services, needs `VITE_GOOGLE_CLIENT_ID`), `lib/localStore.ts` (IndexedDB: last library, unsaved changes, PDFs), `lib/mergeProgress.ts` (three-way merge of annotations), `components/ConnectionNotice.tsx`.
    - **Keep on this device** (reader's More menu, document menu): the PDF opens without a connection. PDFs opened through Drive are kept too, up to 12 files or 400 MB.
  - **Installable app (PWA)**: manifest and service worker by `vite-plugin-pwa` (`vite.config.ts`), icons in `public/icons/`. The app opens without a connection. A new version is announced by `UpdateNotice` and never reloads the page by itself. "Install the app" is in the account menu.
  - **Phones**: Back closes the topmost layer (`hooks/useBackButton.ts`), a sideways swipe turns the page in single-page view, screens respect the notch and home bar (`--safe-top` / `--safe-bottom` / `--safe-left` / `--safe-right`) and use `dvh` heights, and fields use at least 16 px so that iPhones do not zoom.
  - **One visual language**: every screen uses the library's look (`library-paper` background, `--surface` panels, `#16150f` ink, round controls, folder colours from `PALETTE`, `primaryBtn` / `quietBtn` in `library/shared.tsx`) and plain wording. Text is at least 12 px. The Animation Studio keeps its own "Nature of Code" theme.
  - **Sign-in** (`SignInScreen.tsx`): one Google button beside a picture of the library (`FolderArt` from `library/FolderCard.tsx`).
  - **Intro for new users** (`library/Onboarding.tsx`): make folders, try the highlighter on a sample page, add the first PDF. Can be reopened from the account menu.
  - **Search** (`search/CommandPalette.tsx`, Ctrl/Cmd K): "Inside documents" (semantic) and "Titles"; before anything is typed it lists what was read last.
  - **Text view** (`MarkdownReader.tsx`): shows headings, lists and bold text of the extracted Markdown; blocks off screen are skipped with `content-visibility`.
  - **Reading calendar**: books in the colour of their folder; on phones a dot per book with the titles listed below.
  - **Reader bar** (`components/reader/ReaderBar.tsx`): back button with folder name and document title, Search (⌘K), **More** (Pages / Text / Both view, notes and highlights, AI index action, dark mode, Drive save state) and a black **Ask** pill for the AI chat. The reader no longer shows a document list; documents are switched through the library folders.
  - **Tool pill** (`PDFReader.tsx`): floats at the bottom of the page like the library nav. It holds page back / page number / page forward, Select, Highlight, Note, Pen, Shapes (Rectangle, Circle, Line, Arrow, Text box) and Eraser (stroke or partial), plus a colour swatch shown only while a drawing tool is in use. Its **More** menu holds zoom, Lock zoom, Find in document, Pages and contents, Continuous scroll and Full screen. The menus open upwards as `fixed` popovers outside the pill's transformed wrapper, so they are never clipped or misplaced.
  - **Reading buddy** (`components/reader/PixelPet.tsx`): a small pixel pet on the pill's top edge, a frog, cat, rat or goat, picked (or switched off) under **More** → Reading buddy. It walks to the tool in use and holds a highlighter or pencil for those tools, swipes yellow at a new highlight, scribbles after a pen stroke, smiles and wiggles on hover, hops on page turns, celebrates the last page, strolls along the pill after 20 s alone and dozes off after a minute; clicking it pets it. It keeps still under reduced motion.
  - **Seamless Document Switching & Full Loading States**: When selecting or switching documents from the sidebar, the viewport immediately displays a centered document loader (`z-50`, spinning ring with `FileText` icon, document title, and live binary streaming status) rather than flashing a blank screen or empty welcome view while the binary is being downloaded and parsed.
- **Cross-device State Sync & Last Read Page Restore**:
  - Real-time sync of reading progress, zoom settings, and annotations to Google Drive and NeonDB PostgreSQL.
  - **Automatic Resume at Last Read Page**: When opening any PDF document, the reader automatically resumes exactly at the page where it was last closed.
  - **Multi-Tier Timestamp-Aware Page Recovery**: Resolves last read page dynamically by comparing timestamps across Google Drive `syncData.books[bookId].currentPage`, backend document metadata, and synchronous client-side `localStorage` fallback (`cloudreader_last_page_{bookId}` and `cloudreader_last_time_{bookId}`), ensuring the absolute most recent page is restored regardless of network debounce drops or cross-device discrepancies.
  - **Programmatic Scroll-Lock on Initial Load**: In continuous scroll mode, an initial layout effect detects document completion, suppresses the scroll-spy listener to prevent resetting the page to 1, and performs an instant (`behavior: 'auto'`) scroll jump to the target page container or height-preserving spacer div.
  - **Zero-Loss Page Persistence**: Current reading progress is saved synchronously to `localStorage` on page change, upon switching documents, and via window `beforeunload` handlers before debounced cloud sync triggers.

### 3. Asynchronous Event-Driven Ingestion Pipeline (Kafka + Workers)

- Distributed, event-driven background processing for PDF ingestion:
  - `fetch_worker`: Downloads PDF binaries from Google Drive / local file store.
  - `parse_worker`: Extracts text and metadata page-by-page.
  - `chunk_worker`: Generates semantic text chunks with page-aware metadata.
  - `embed_worker`: Computes dense vector embeddings using NVIDIA NeMo / Embedding models.
  - `store_worker`: Upserts chunk vectors and metadata into ChromaDB vector store and updates NeonDB PostgreSQL state.
  - `dlq_worker`: Handles Dead Letter Queue retries and error tracking.

### 4. Advanced RAG & AI Reading Assistant

- **Semantic Vector Search**: Powered by ChromaDB vector collections per book/document.
- **Reranking**: Cross-encoder / reranking service to select the most relevant chunks.
- **Google ADK 2.0 Multi-Agent Orchestrator (`app/agents/orchestrator.py`)**:
  - Central orchestrator coordinating `root_agent`, `chat_agent`, `p5js_agent`, and `pdf_notes_agent` via `LlmAgent`, `InMemorySessionService`, `InMemoryMemoryService`, and `Runner`.
  - **Root Coordinator Agent (`root_agent/`)**: Primary user entrypoint. Orchestrates intents, delegating document Q&A to `cloud_pdf_rag_agent`, invoking `p5js_agent` as an `AgentTool` for animations, and invoking `pdf_notes_agent` as an `AgentTool` for PDF note generation.
  - **Document RAG Specialist (`chat_agent/`)**: Equipped with scoped vector retrieval (`retrieve_document_context`) and semantic memory search (`search_conversation_memory`) tools. Provides page-cited answers.
  - **P5.js Creative Visualization Specialist (`p5js_agent/`)**:
    - Equipped with the `p5js` skill loaded dynamically via ADK `SkillToolset` (`load_skills_from_dir`), granting the agent native tools: `list_skills`, `load_skill`, `load_skill_resource`, and `run_skill_script`.
    - Leverages skill guidelines and references (`references/animation.md`, `references/visual-effects.md`, `references/creative-direction.md`, `references/color-systems.md`, etc.).
    - Generates self-contained, interactive, 60fps p5.js animations encapsulated in `p5js ... ` markdown blocks, rendered by the frontend's sandboxed iframe `P5Renderer` with play/pause, restart, code inspection, clipboard copy, and responsive fullscreen lightbox modal controls.
  - Multi-session chat history persisted in PostgreSQL and rehydrated into ADK sessions.
  - **Server-Sent Events (SSE) Streaming, Real-Time Thoughts & Action Statuses**:
    - Streams chunked AI responses, model reasoning/thoughts (`thought`), and intermediate agent action statuses (`status`) to the frontend in real-time.
    - Captures tool calls in flight (e.g., `"Searching indexed document passages..."`, `"Generating interactive simulation..."`, `"Synthesizing and compiling PDF study notes..."`) and displays them inside a collapsible `ThoughtAccordion` with a pulsing brain indicator and progress spinner before text answers appear.
    - Retains accumulated thoughts alongside finalized messages for post-turn inspection.
    - To prevent serverless PostgreSQL connection timeouts during long turns (such as multi-step Playwright PDF generation or in-depth RAG synthesis), the engine configures TCP keepalives and `pool_recycle`, and the chat controller implements resilient assistant message persistence that auto-reconnects with a fresh `SessionLocal` if the primary idle connection drops mid-stream.
  - **In-Memory PDF Notes Generation Specialist (`pdf_notes_agent/`)**:
    - Activated when the user requests study notes, revision summaries, study guides, cheatsheets, or PDF exports.
    - Retrieves relevant RAG context via `retrieve_document_context`, synthesizes comprehensive notes in structured semantic HTML (callout boxes, key concept blocks, tables, review questions, code blocks, executive summary), then calls `create_pdf_note` tool.
    - `create_pdf_note` invokes `app/services/pdf_generator.py` which uses **Playwright headless Chromium** to compile a premium A4 HTML document into **raw in-memory PDF bytes** with zero disk writes, eliminating the need for backend storage or external object stores.
    - The PDF bytes are base64-encoded and attached to the SSE stream `final_payload.generated_pdf` (with title, filename, size, and summary).
    - In the frontend chat view, `ChatMessageList` displays a stylized **Generated PDF Notes Card** with instant **Download & Save PDF** (creates an in-memory client `Blob` and triggers direct browser download) and **Open in Browser** (previews the Blob URL in a new tab) actions.
  - **Frontend P5.js Animation Suite (`P5Renderer.tsx`, `ChatMessageList.tsx`, `ChatDrawer.tsx`)**:
    - **Universal Format Support**: Seamlessly renders both raw JavaScript sketches (`function setup()`) and complete standalone HTML5 applications (`<!DOCTYPE html>` with interactive buttons, sliders, and controls).
    - **DOM Canvas Parent Fix**: Automatically replaces `<canvas id="canvas">` with `<div id="canvas">` when rendering full HTML sketches, resolving the browser canvas fallback invisibility bug.
    - **Unescaped HTML Preprocessor**: Detects raw `<!DOCTYPE html> ... </html>` documents in chat responses and wraps them into `p5js` code fences so they render as live interactive sandboxes instead of broken markdown text.
    - **Debounced Stream Rendering**: Prevents iframe churn and flashing during live token streaming by debouncing updates and displaying a sleek shimmering loader while simulation logic compiles.
    - **Dark Simulation Canvas**: Sandboxed iframe with an optimized dark viewport (`#09090b`) to highlight vibrant generative graphics and eliminate harsh light borders.
    - **Transport & Code Controls**: Inline and full-screen transport controls (Play, Pause, Restart, Code/Canvas view toggle, and One-click Code Copy with checkmark confirmation).
    - **Fullscreen Lightbox Experience**: Full-screen modal with darkened backdrop and quick keyboard shortcuts (`Space` to Play/Pause, `R` to Restart, `Esc` to Exit).
    - **One-Click Animation Discovery**: Quick action prompt chips in `ChatDrawer` and suggested prompts in `ChatMessageList` to trigger visual simulations with a single click.
    - **Redesigned Modern Chat & Conversational History Drawer (`ChatDrawer.tsx`)**:
      - **Collapsible Sliding History Panel**: Dedicated slide-out drawer (`History` icon with badge counter) featuring real-time search across past conversations, formatted timestamps, active session highlights, and one-click deletion with confirmation.
      - **Inline Session Renaming**: Double-click or pen icon triggers quick inline editing of conversation titles with instant save.
      - **Enhanced Knowledge Scope Selector**: Compact chip displaying current document, folder, or entire library scope with clean dropdown menu.
      - **Auto-Expanding Textarea with Keyboard Shortcuts**: Multi-line auto-resizing input box supporting `Enter` to submit and `Shift + Enter` for new lines, with disabled states during generation.
      - **Categorized Starter Cards & Quick Prompt Chips**: Redesigned empty state with 4 distinct prompt cards (Interactive Animation, Synthesize PDF Notes, Core Insights, Methodology & Data) and horizontal action chips above the prompt bar.
      - **One-Click Message Clipboard Copy**: Hovering assistant responses displays a quick "Copy" trigger with checkmark visual feedback.
    - **PDF Notes Download Card**: When the assistant generates PDF notes via `pdf_notes_agent`, `ChatMessageList` automatically detects the download link in the response and renders a stylized **Generated PDF Notes** card (emerald-themed, with FileText icon, document title, A4 format badge, and two action buttons: **Download PDF** and **Open in Browser**).
    - **Suggested Prompts**: Includes `📝 Generate PDF study notes on this topic` alongside the existing animation prompt.
    - **Stitch On-Demand Interactive Animation Studio Window (`AnimationStudioWindow.tsx`)**:
      - Docks directly above the reading document canvas (`bottom-3 left-4 right-4 md:left-6 md:right-6 z-30`) with an elevated glassmorphic panel (`backdrop-blur-xl`, `border-[#fa5d19]/25`, `rounded-2xl`, `shadow-2xl`).
      - **Studio Header**: Dynamic simulation title, grounded page badge with jump-to-page deep linking, playback speed toggles (`0.5x`, `1x`, `2x`), restart simulation button, code inspector toggle, fullscreen/expand button, bottom dock/collapse chevron, and close/collapse button.
      - **Split Studio Layout**:
        - **8-Column Simulation Canvas**: Embedded 60 FPS sandboxed iframe with runtime error protection, active particle sample counter, universe area stats, play/pause and replay controls, and live calculated Bayesian probability / mathematical formula result badge.
        - **4-Column Parameter Playground**: Live interactive sliders (`Prior Probability P(A)`, `Evidence Occurrence P(B)`, `Likelihood P(B | A)`) that instantly update and re-calculate probability values, a visual insight card explaining the mathematical flow, one-click code copying, and a "Collapse to Chat" action.
      - **Seamless Chat Integration**: Chat messages containing p5.js blocks provide an "Open in Animation Studio ↗" button that elevates the animation directly into the docked studio window without cluttering the chat history.

### 5. Document Indexing Visibility & Dynamic AI Copilot Lifecycle
- **Bulk Indexing Status Pre-fetch (`GET /api/books/index-statuses`)**:
  - Automatically called upon dashboard landing (`initAuth` and `loadLibrary`) to retrieve a full map of indexing statuses across all user documents in a single query.
  - Eliminates latency and accidental re-indexing triggers: every document in the library list immediately knows whether it is `INDEXED`, `PROCESSING`, `FAILED`, or unindexed without waiting for individual on-demand lookups or user clicks.
  - Automatically resumes polling for any documents currently in `PROCESSING` state across browser reloads.
- **Context-Aware Dynamic AI Copilot Header Button (`MainDashboard.tsx`)**:
  - The primary action button in the top navigation bar dynamically adapts to the current document's exact indexing lifecycle:
    1. **Unindexed Document (`UPLOADED` / `NOT_INDEXED`)**: Displays **`Index for AI`** (`Sparkles`). Clicking queues the document for processing via `startIndexing(activeBookId)`.
    2. **In-Flight Processing (`PROCESSING`)**: Morphologically changes to display real-time Kafka stage metrics and percentage (e.g. `Parsing 45p 25%`, `Embedding 120c 45%`, `Indexing 60/120 50%`) with an animated spinner (`RefreshCw`) and micro-progress bar. Polling is active only during this state.
    3. **Indexing Complete (`INDEXED`)**: Automatically converts into the **`AI Copilot`** (AI Chat) toggle button with an emerald pulse indicator, allowing immediate conversational Q&A and scoped document queries upon completion.
    4. **Failure State (`FAILED`)**: Displays **`Index Failed • Retry`** with error tooltips and one-click retry trigger.
- **Document actions menu** (formerly in `DocumentSidebar.tsx`, now on each row of `library/FolderView.tsx`; the reader no longer mounts the sidebar):
  - Keeps the document list ultra-clean and distraction-free: displays only the truncated file name, reading progress fraction, and circular progress gauge.
  - Replaced inline badges and direct delete icon with a persistent three-dot context menu (`MoreVertical`):
    - **Remove from Index** (shown only for indexed documents): Purges document vector embeddings from ChromaDB, deletes parsed markdown and storage artifacts, and resets the document's indexing state to unindexed without deleting the PDF file (`DELETE /api/books/{book_id}/index`).
    - **Index for AI** (shown for unindexed documents): Dispatches the document into the Kafka pipeline.
    - **Delete**: Safely removes the document from Google Drive and purges sync entries.
    - Click-outside backdrop dismissal and extensible for future actions.
  - **Touch & Mobile Optimized Action Icon Visibility**: Removed hover-dependent hidden opacity (`opacity-0 group-hover:opacity-100`) from all primary action triggers across the sidebar, folder management (`FolderTree`), citation cards, annotation panels, and document viewers. Icons and action buttons remain visible by default on mobile touchscreens without requiring mouse hover states.

**Current behaviour** (details in `FLOW.md` 2.1): statuses arrive with `GET /api/books`; a lost or
outdated index shows "Restore index" and is rebuilt from cached text and embeddings. Retrieval fetches
30 candidates and reranks them. Backend tests: `python -m unittest discover -s tests` in `backend/`.

### 6. Google Drive Hierarchical Notes Organization & Dedicated Notes Tab
- **Exclusion from General Documents (`Files` tab)**:
  - AI-generated note PDFs stored inside `Cloud PDF Reader Notes` (or its document subfolders) are explicitly excluded from the main document library list (`/api/books`) and general folder book counts (`/api/directories`).
  - Ensures regular reading materials remain uncluttered while AI revision notes are sequestered into their dedicated section.
- **Document-Grouped Cloud Drive Storage (`Cloud PDF Reader Notes/<Document Name>/`)**:
  - Automatically captures and saves agent-generated study notes into user's Google Drive inside an organized directory hierarchy:
    - Root folder: `Cloud PDF Reader Notes/`
    - Subfolder: `<Clean Document Name>/` (derived from document scope or session metadata; falls back to `General Notes/` for cross-document queries)
    - File: `<Note Title>.pdf`
  - Leverages user OAuth access token via `google_drive_service.ensure_folder_path` which discovers or creates each level of the directory hierarchy without duplication.
  - Returns Google Drive metadata (`drive_file_id`, `drive_folder_name`, `drive_web_link`) back to the frontend through ADK stream events.
  - Chat and export views display a **Saved in Google Drive: <Document Name>** badge and a direct **Open in Google Drive** deep link.
  - Provides a dedicated `POST /api/notes/save-to-drive` endpoint for on-demand synchronization or manual re-uploading from client buffers.
- **Dedicated Sidebar Notes Tab (`DocumentSidebar.tsx`)**:
  - Not reachable at the moment: the reader no longer mounts `DocumentSidebar`, and the library home has no entry for AI notes yet.
  - Dedicated **Notes** tab in the library sidebar (alongside **Files** and **Folders**).
  - Fetches and displays AI note groups via `GET /api/notes/drive`.
  - Accordion hierarchy per document: Document folders are clearly labelled by document name with item count badges. Expanding a folder lists all AI note PDFs generated for that document with creation dates, file sizes, direct reader preview (`selectBook`), and Google Drive deep links.
  - Page sticky annotations remain accessible in a complementary sub-section below the document notes hierarchy.

### 7. Modular ASCII Book Loader & Micro-Icon Component System (`BookLoader` / `BookAsciiIcon`)
- **8-Frame Sequential Page-Flipping Animation (`BOOK_ASCII_FRAMES`)**:
  - Custom monospace ASCII art derived directly from `frontend/book.txt` representing an open book.
  - Smooth 8-frame sequential animation simulating authentic page turns: peeling up from the right stack, rising towards the spine apex, crossing vertical center, curving leftward, and settling flat onto the left leaf stack.
  - Constant 42-character width and 17-line height matrix preventing any DOM jitter, font shifting, or layout reflow during animation cycles.
- **Dual Component Architecture**:
  - **`BookLoader`**: Versatile loading component supporting size scales (`xs`, `sm`, `md`, `lg`, `xl`, `fullscreen`), color themes (`brand`, `amber`, `emerald`, `cyan`, `violet`, `monochrome`), glowing radial backdrops (`showGlow`), indeterminate progress bars, and informative status/subtext strings.
  - **`BookAsciiIcon`**: Ultra-compact, vector-scaled icon (14px to 32px+) powered by an SVG `<text>` / `viewBox="0 0 410 260"` wrapper. Serves as a direct drop-in replacement for standard icon fonts (Lucide) across buttons, header badges, and navigation bars with zero layout overflow.
- **Ubiquitous System Integration**:
  - **`LoadingScreen.tsx`**: Fullscreen initial workspace synchronization overlay.
  - **`PDFReader.tsx`**: High-contrast, glowing document rendering overlay.
  - **`MarkdownReader.tsx`**: Extracted Markdown parsing & layout extraction loading state.
  - **`MainDashboard.tsx`**: Document binary downloading overlay, background saving indicator, and Kafka vector indexing progress pill.
  - **`BookAIPanel.tsx`**: Assistant vector indexing view, chat message streaming indicator, and study notes generation pipeline items.
  - **`DocumentSidebar.tsx`**: Google Drive notes synchronization loading state.
  - **`CommandPalette.tsx`**: ChromaDB vector search query state.
  - **`Button.tsx`**: Global animated loading state across all application buttons.
  - **`IndexingProgressBar.tsx`**: Compact inline document processing indicator.

---

## Technology Stack

### Backend

- **Framework**: FastAPI (Python 3.10+) with Uvicorn / Gunicorn
- **Database**: PostgreSQL (NeonDB / SQLAlchemy ORM / AsyncSession)
- **Message Broker / Pipeline**: Apache Kafka / aiokafka
- **Vector Database**: ChromaDB (HTTP Client / Vector Collections)
- **AI & Embedding Models**: NVIDIA API / OpenAI-compatible client / Google ADK 2.0
- **Agent Skill System**: Google ADK `SkillToolset` + native `p5js` creative coding skill
- **PDF Notes Engine**: Playwright (headless Chromium) + HTML/CSS print layout for A4 PDF generation
- **Monitoring**: Prometheus client metrics & request tracking middleware

### Frontend

- **Framework**: React 19 + TypeScript + Vite
- **Styling**: Tailwind CSS + Custom Design System (`index.css`)
- **PDF Engine**: PDF.js (`pdfjs-dist`)
- **Interactive Animation Engine**: p5.js 1.11.3 (`P5Renderer`) in sandboxed iframes + declarative `AnimationPlayer`
- **State Management**: Zustand / React Hooks
- **Icons & UI**: Lucide React, Radix UI primitives, Canvas 2D overlay

---

## Directory Layout Summary

```
cloud-pdf-reader/
├── backend/
│   ├── app/
│   │   ├── api/            # Legacy API endpoints (auth, books, sync)
│   │   ├── configs/        # Modular service configs (db, redis, chroma, kafka, prometheus, env_loader)
│   │   ├── controllers/    # Business logic controllers (books, chat, directories, etc.)
│   │   ├── middlewares/    # Auth middleware, Prometheus metrics
│   │   ├── models/         # SQLAlchemy models (Book, ChatMessage, User, etc.)
│   │   ├── pipeline/       # Kafka event pipeline (runner, producer, workers: fetch, parse, chunk, embed, store, dlq)
│   │   ├── routes/         # Consolidated API routers (/api/auth, /api/books, /api/chat, etc.)
│   │   ├── schema/         # Pydantic schemas for request/response validation
│   │   ├── services/       # Core services (rag_service, drive, chroma, rerank, pdf_generator)
│   │   ├── agents/         # Dedicated Google ADK 2.0 multi-agent architecture
│   │   │   ├── orchestrator.py # Multi-agent execution, memory indexing & session rehydration
│   │   │   ├── root_agent/ # Root coordinator agent (intent routing & p5js_agent as tool)
│   │   │   │   ├── agent.py
│   │   │   │   └── prompts.py
│   │   │   ├── chat_agent/ # Specialized document research & scoped RAG agent
│   │   │   │   ├── agent.py
│   │   │   │   ├── tools.py
│   │   │   │   └── prompts.py
│   │   │   ├── p5js_agent/ # Specialized p5.js animation & generative coding agent
│   │   │   │   ├── __init__.py
│   │   │   │   ├── agent.py
│   │   │   │   └── prompts.py
│   │   │   ├── pdf_notes_agent/ # Specialist agent for generating PDF study/revision notes
│   │   │   │   ├── __init__.py
│   │   │   │   ├── agent.py     # LlmAgent definition with RAG + pdf tools
│   │   │   │   ├── prompts.py   # HTML structure guidelines & quality standards
│   │   │   │   └── tools.py     # create_pdf_note() → calls pdf_generator.py
│   │   │   └── skills/     # Agent-loadable skills
│   │   │       └── p5js/   # p5.js production skill (SKILL.md, references, scripts, templates)
│   │   ├── config.py       # Global environment settings (supports APP_ENV)
│   │   ├── db.py           # Database connection & session manager
│   │   └── main.py         # FastAPI application entrypoint & lifespan
│   ├── .env                # Base secrets and APP_ENV mode
│   ├── .env.development    # Local development configuration overrides
│   ├── .env.production     # Production configuration overrides
│   └── requirements.txt    # Backend Python dependencies
├── frontend/
│   ├── src/
│   │   ├── components/     # UI components (Reader, Sidebars, Annotations, Chat, Modals; library/ holds the folder-grid home)
│   │   ├── hooks/          # Custom React hooks
│   │   ├── lib/            # API client and networking utilities
│   │   ├── services/       # Frontend service abstractions
│   │   ├── store/          # Zustand state stores
│   │   ├── types.ts        # Global TypeScript interfaces
│   │   └── index.css       # Tailwind CSS & design tokens
│   ├── package.json        # Frontend Node dependencies
│   └── vite.config.ts      # Vite bundler configuration
├── DESCRIPTION.md          # High-level architecture and project overview
├── FLOW.md                 # Detailed data, control, and ingestion workflow diagrams
└── rule.md                 # Agent instruction to keep DESCRIPTION.md and FLOW.md updated
```
