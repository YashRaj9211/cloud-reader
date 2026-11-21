import React, { useState, useRef, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  Plus,
  Send,
  Sparkles,
  Layers,
  FileText,
  Folder,
  Globe,
  Trash2,
  Edit2,
  Check,
  History,
  MessageSquare,
  Search,
  ChevronDown,
  Clock,
  Sparkle,
  SlidersHorizontal,
  Bot,
} from "lucide-react";
import { useAppStore } from "../../store";
import { ScopeType } from "../../types";
import { ChatMessageList } from "./ChatMessageList";

export const ChatDrawer: React.FC = () => {
  const {
    chatOpen,
    setChatOpen,
    chatSessions,
    activeSession,
    activeSessionId,
    chatLoading,
    chatError,
    chatScope,
    books,
    folders,
    activeBookId,
    activeFolderId,
    loadChatSessions,
    createSession,
    selectSession,
    deleteSession,
    renameSession,
    sendMessage,
    setChatScope,
    changePage,
    selectBook,
  } = useAppStore();

  const [inputMessage, setInputMessage] = useState("");
  const [editingTitle, setEditingTitle] = useState<string | null>(null);
  const [newTitleVal, setNewTitleVal] = useState("");
  const [historySidebarOpen, setHistorySidebarOpen] = useState(false);
  const [historySearchQuery, setHistorySearchQuery] = useState("");
  const [scopeDropdownOpen, setScopeDropdownOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (chatOpen) {
      loadChatSessions();
    }
  }, [chatOpen, loadChatSessions]);

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 130)}px`;
    }
  }, [inputMessage]);

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!inputMessage.trim() || chatLoading) return;
    const content = inputMessage.trim();
    setInputMessage("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
    await sendMessage(content);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleJumpToPage = async (pageNumber: number, documentId?: string) => {
    // selectBook maps internal document UUIDs to the library (Drive) id and
    // no-ops when that book is already open
    if (documentId) {
      await selectBook(documentId);
    }
    changePage(pageNumber);
  };

  const handleScopeChange = (type: ScopeType) => {
    let id: string | null = null;
    if (type === "DOCUMENT") id = activeBookId;
    if (type === "FOLDER") id = activeFolderId;

    setChatScope({ type, id });
    setScopeDropdownOpen(false);

    const scopeLabel =
      type === "DOCUMENT"
        ? books.find((b) => b.id === id)?.name || "Document"
        : type === "FOLDER"
          ? folders.find((f) => f.id === id)?.name || "Folder"
          : "All Documents";

    createSession(`Chat: ${scopeLabel}`, type, id);
  };

  if (!chatOpen) return null;

  const currentBook = books.find((b) => b.id === activeBookId);

  const filteredSessions = chatSessions.filter((s) =>
    s.title.toLowerCase().includes(historySearchQuery.toLowerCase()),
  );

  return (
    <AnimatePresence>
      <motion.aside
        initial={{ x: "100%", opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        exit={{ x: "100%", opacity: 0 }}
        transition={{ type: "spring", damping: 28, stiffness: 300 }}
        className="fixed inset-y-0 right-0 z-40 w-full sm:w-[460px] bg-white dark:bg-[#121214] border-l border-stone-200/80 dark:border-stone-800 shadow-2xl flex flex-col overflow-hidden select-text"
      >
        {/* Top Header */}
        <div className="px-4 py-3 border-b border-stone-200/80 dark:border-stone-800/80 flex items-center justify-between gap-2 bg-stone-50/80 dark:bg-[#161619] backdrop-blur-md">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={() => setHistorySidebarOpen(!historySidebarOpen)}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer relative ${
                historySidebarOpen
                  ? "bg-[#fa5d19]/15 text-[#fa5d19]"
                  : "text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100 hover:bg-stone-200/60 dark:hover:bg-stone-800"
              }`}
              title="Chat History"
            >
              <History className="w-4 h-4" />
              {chatSessions.length > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#fa5d19] text-white text-[9px] font-bold flex items-center justify-center">
                  {chatSessions.length > 99 ? "99+" : chatSessions.length}
                </span>
              )}
            </button>

            <div className="min-w-0">
              {editingTitle !== null ? (
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={newTitleVal}
                    onChange={(e) => setNewTitleVal(e.target.value)}
                    className="text-xs px-2 py-0.5 rounded border border-[#fa5d19] bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 focus:outline-none"
                    autoFocus
                  />
                  <button
                    onClick={() => {
                      if (activeSessionId && newTitleVal.trim()) {
                        renameSession(activeSessionId, newTitleVal.trim());
                      }
                      setEditingTitle(null);
                    }}
                    className="text-emerald-500 hover:text-emerald-600 p-0.5"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  <h3
                    onClick={() => {
                      if (activeSession) {
                        setEditingTitle(activeSession.id);
                        setNewTitleVal(activeSession.title);
                      }
                    }}
                    className="font-semibold text-xs sm:text-sm text-stone-900 dark:text-stone-100 truncate cursor-pointer hover:text-[#fa5d19] transition-colors"
                    title="Click to rename"
                  >
                    {activeSession?.title || "AI Copilot"}
                  </h3>
                  {activeSession && (
                    <button
                      onClick={() => {
                        setEditingTitle(activeSession.id);
                        setNewTitleVal(activeSession.title);
                      }}
                      className="text-stone-400 hover:text-stone-600 dark:hover:text-stone-300 p-0.5 opacity-60 hover:opacity-100 transition-opacity"
                    >
                      <Edit2 className="w-2.5 h-2.5" />
                    </button>
                  )}
                </div>
              )}
              <div className="flex items-center gap-1.5 text-[11px] text-stone-400 dark:text-stone-500">
                <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                <span>Grounded RAG Assistant</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={() =>
                createSession("New Chat", chatScope.type, chatScope.id)
              }
              className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[#fa5d19]/10 text-[#fa5d19] hover:bg-[#fa5d19]/20 transition-all flex items-center gap-1 cursor-pointer"
              title="Start a new chat session"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">New Chat</span>
            </button>
            <button
              onClick={() => setChatOpen(false)}
              className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 hover:bg-stone-200/60 dark:hover:bg-stone-800 transition-colors"
              title="Close chat"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sliding History Sidebar Overlay */}
        <AnimatePresence>
          {historySidebarOpen && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="border-b border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-[#161619] overflow-hidden"
            >
              <div className="p-3 space-y-2 max-h-64 flex flex-col">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-400 dark:text-stone-500">
                    Chat History ({chatSessions.length})
                  </span>
                  <button
                    onClick={() =>
                      createSession("New Chat", chatScope.type, chatScope.id)
                    }
                    className="text-[11px] text-[#fa5d19] hover:underline flex items-center gap-1 font-medium"
                  >
                    <Plus className="w-3 h-3" /> New
                  </button>
                </div>

                {/* History Search Box */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-stone-400" />
                  <input
                    type="text"
                    placeholder="Search past conversations..."
                    value={historySearchQuery}
                    onChange={(e) => setHistorySearchQuery(e.target.value)}
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700/80 text-stone-800 dark:text-stone-200 placeholder-stone-400 focus:outline-none focus:border-[#fa5d19]"
                  />
                </div>

                {/* History Items List */}
                <div className="overflow-y-auto space-y-1 flex-1 pr-1 custom-scrollbar">
                  {filteredSessions.length === 0 ? (
                    <div className="text-center py-4 text-xs text-stone-400">
                      {historySearchQuery
                        ? "No matching chats found."
                        : "No conversations yet."}
                    </div>
                  ) : (
                    filteredSessions.map((s) => {
                      const isActive = s.id === activeSessionId;
                      const dateStr = s.created_at
                        ? new Date(s.created_at).toLocaleDateString(undefined, {
                            month: "short",
                            day: "numeric",
                          })
                        : "";

                      return (
                        <div
                          key={s.id}
                          onClick={() => {
                            selectSession(s.id);
                            setHistorySidebarOpen(false);
                          }}
                          className={`group flex items-center justify-between px-2.5 py-2 rounded-lg text-xs cursor-pointer transition-all ${
                            isActive
                              ? "bg-[#fa5d19]/15 text-[#fa5d19] font-medium"
                              : "text-stone-700 dark:text-stone-300 hover:bg-stone-200/50 dark:hover:bg-stone-800/60"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <MessageSquare
                              className={`w-3.5 h-3.5 shrink-0 ${isActive ? "text-[#fa5d19]" : "text-stone-400"}`}
                            />
                            <span className="truncate">{s.title}</span>
                          </div>

                          <div className="flex items-center gap-1 shrink-0 ml-2">
                            {dateStr && (
                              <span className="text-[10px] text-stone-400 dark:text-stone-500 font-mono">
                                {dateStr}
                              </span>
                            )}
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteSession(s.id);
                              }}
                              className="opacity-0 group-hover:opacity-100 p-1 rounded hover:text-rose-500 text-stone-400 transition-opacity"
                              title="Delete conversation"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Scope Selector Sub-bar */}
        <div className="px-4 py-2 bg-stone-100/70 dark:bg-[#141416] border-b border-stone-200/80 dark:border-stone-800 flex items-center justify-between text-xs">
          <div className="flex items-center gap-1.5 text-stone-500 dark:text-stone-400">
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#fa5d19]" />
            <span className="font-medium">Knowledge Scope:</span>
          </div>

          <div className="relative">
            <button
              onClick={() => setScopeDropdownOpen(!scopeDropdownOpen)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white dark:bg-stone-800 border border-stone-200 dark:border-stone-700 text-xs font-medium text-stone-800 dark:text-stone-200 hover:border-[#fa5d19] transition-colors shadow-2xs"
            >
              {chatScope.type === "DOCUMENT" && (
                <>
                  <FileText className="w-3.5 h-3.5 text-[#fa5d19]" />
                  <span className="truncate max-w-[140px]">
                    {currentBook ? currentBook.name : "Current Document"}
                  </span>
                </>
              )}
              {chatScope.type === "FOLDER" && (
                <>
                  <Folder className="w-3.5 h-3.5 text-amber-500" />
                  <span>Folder Scope</span>
                </>
              )}
              {chatScope.type === "ALL" && (
                <>
                  <Globe className="w-3.5 h-3.5 text-blue-500" />
                  <span>Entire Library</span>
                </>
              )}
              <ChevronDown className="w-3 h-3 text-stone-400" />
            </button>

            {scopeDropdownOpen && (
              <div className="absolute right-0 mt-1.5 w-52 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl shadow-xl z-50 p-1.5 space-y-1">
                <button
                  onClick={() => handleScopeChange("DOCUMENT")}
                  disabled={!activeBookId}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-40 text-left transition-colors"
                >
                  <FileText className="w-4 h-4 text-[#fa5d19] shrink-0" />
                  <div className="truncate">
                    <p className="font-medium truncate">Current Document</p>
                    <p className="text-[10px] text-stone-400 truncate">
                      {currentBook?.name || "No document selected"}
                    </p>
                  </div>
                </button>

                <button
                  onClick={() => handleScopeChange("ALL")}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 text-left transition-colors"
                >
                  <Globe className="w-4 h-4 text-blue-500 shrink-0" />
                  <div>
                    <p className="font-medium">Entire Library</p>
                    <p className="text-[10px] text-stone-400">
                      Search all indexed PDFs
                    </p>
                  </div>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Error banner */}
        {chatError && (
          <div className="bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 text-xs px-4 py-2 border-b border-rose-200 dark:border-rose-900 flex justify-between items-center">
            <span>{chatError}</span>
            <button onClick={() => useAppStore.setState({ chatError: null })}>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Message Stream */}
        <ChatMessageList
          messages={activeSession?.messages || []}
          loading={chatLoading}
          onJumpToPage={handleJumpToPage}
          onPromptClick={(prompt) => {
            setInputMessage(prompt);
            textareaRef.current?.focus();
          }}
        />

        {/* Chat Input & Prompts Section */}
        <div className="p-3.5 border-t border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#141416]">
          {/* Quick Action Chips */}
          <div className="flex items-center gap-1.5 mb-2.5 overflow-x-auto pb-1 scrollbar-none">
            <button
              type="button"
              onClick={() => {
                setInputMessage(
                  "Generate an interactive p5.js animation to visually explain the main concept of this document",
                );
                textareaRef.current?.focus();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium bg-[#fa5d19]/10 text-[#fa5d19] hover:bg-[#fa5d19]/20 border border-[#fa5d19]/30 transition-all shrink-0 cursor-pointer shadow-xs"
            >
              <Sparkles className="w-3 h-3 text-[#fa5d19]" />
              <span>Animate Concept</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setInputMessage(
                  "Generate comprehensive study notes and summary for this chapter",
                );
                textareaRef.current?.focus();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 border border-emerald-500/30 transition-all shrink-0 cursor-pointer"
            >
              <FileText className="w-3 h-3 text-emerald-500" />
              <span>Generate Study Notes</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setInputMessage(
                  "Summarize the key takeaways and conclusions of this document",
                );
                textareaRef.current?.focus();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium bg-stone-100 hover:bg-stone-200 dark:bg-stone-800 dark:hover:bg-stone-700 text-stone-600 dark:text-stone-300 border border-stone-200/80 dark:border-stone-700 transition-colors shrink-0 cursor-pointer"
            >
              <span>Key Takeaways</span>
            </button>
          </div>

          {/* Textarea Input Form */}
          <form
            onSubmit={handleSend}
            className="relative rounded-2xl bg-stone-100/90 dark:bg-stone-800/60 border border-stone-200 dark:border-stone-700/80 focus-within:border-[#fa5d19] focus-within:ring-2 focus-within:ring-[#fa5d19]/20 transition-all p-1.5 flex flex-col"
          >
            <textarea
              ref={textareaRef}
              rows={1}
              value={inputMessage}
              onChange={(e) => setInputMessage(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask anything or request notes/simulations (Enter to send)..."
              disabled={chatLoading}
              className="w-full bg-transparent resize-none px-2.5 py-1.5 text-xs sm:text-[13px] text-stone-900 dark:text-stone-100 placeholder-stone-400 focus:outline-none max-h-32 leading-relaxed"
            />
            <div className="flex items-center justify-between pt-1 px-1.5">
              <span className="text-[10px] text-stone-400 font-mono">
                Shift + Enter for newline
              </span>
              <button
                type="submit"
                disabled={!inputMessage.trim() || chatLoading}
                className="p-1.5 rounded-xl bg-[#fa5d19] text-white hover:bg-[#ff7a3d] disabled:opacity-25 disabled:hover:bg-[#fa5d19] transition-all cursor-pointer flex items-center justify-center shrink-0 shadow-xs"
                title="Send message"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </div>
          </form>
          <div className="text-[10px] text-center text-stone-400/80 mt-2">
            AI responses cite exact document pages with clickable jump-to-page
            links.
          </div>
        </div>
      </motion.aside>
    </AnimatePresence>
  );
};
