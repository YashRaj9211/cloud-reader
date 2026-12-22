import React, { useState, useRef, useEffect } from "react";
import { motion } from "motion/react";
import { X, Plus, Trash2, Check, History, Search, ChevronDown, ArrowUp } from "lucide-react";
import { useAppStore } from "../../store";
import { useShallow } from 'zustand/react/shallow';
import { ScopeType } from "../../types";
import { title } from "../library/shared";
import AssetSlot from "../library/AssetSlot";
import { AI_OFF } from "../ConnectionNotice";
import { ChatMessageList, SUGGESTIONS } from "./ChatMessageList";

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
  } = useAppStore(
    useShallow((s) => ({ chatOpen: s.chatOpen, setChatOpen: s.setChatOpen, chatSessions: s.chatSessions, activeSession: s.activeSession, activeSessionId: s.activeSessionId, chatLoading: s.chatLoading, chatError: s.chatError, chatScope: s.chatScope, books: s.books, folders: s.folders, activeBookId: s.activeBookId, activeFolderId: s.activeFolderId, loadChatSessions: s.loadChatSessions, createSession: s.createSession, selectSession: s.selectSession, deleteSession: s.deleteSession, renameSession: s.renameSession, sendMessage: s.sendMessage, setChatScope: s.setChatScope, changePage: s.changePage, selectBook: s.selectBook })),
  );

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

  const isOff = useAppStore((s) => s.connection !== "server");

  if (!chatOpen) return null;

  const currentBook = books.find((b) => b.id === activeBookId);

  const filteredSessions = chatSessions.filter((s) =>
    s.title.toLowerCase().includes(historySearchQuery.toLowerCase()),
  );

  const iconBtn =
    "w-10 h-10 shrink-0 rounded-full grid place-items-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-black/[.05] dark:hover:bg-white/10 cursor-pointer transition-colors";
  const scopeLabel =
    chatScope.type === "DOCUMENT"
      ? currentBook
        ? title(currentBook)
        : "This document"
      : chatScope.type === "FOLDER"
        ? folders.find((f) => f.id === chatScope.id)?.name || "This folder"
        : "Whole library";
  const saveTitle = () => {
    if (activeSessionId && newTitleVal.trim()) renameSession(activeSessionId, newTitleVal.trim());
    setEditingTitle(null);
  };
  const hasMessages = !!activeSession?.messages?.length;
  const suggest = (prompt: string) => {
    setInputMessage(prompt);
    textareaRef.current?.focus();
  };

  return (
    <motion.aside
      aria-label="AI chat"
      initial={{ x: "100%" }}
      animate={{ x: 0 }}
      transition={{ type: "spring", damping: 32, stiffness: 320 }}
      className="fixed inset-y-0 right-0 z-40 w-full sm:w-[460px] pr-[var(--safe-right)] bg-[var(--surface)] text-[var(--text)] border-l border-[var(--line)] shadow-[0_0_60px_-20px_rgba(0,0,0,.45)] flex flex-col overflow-hidden select-text"
    >
      {/* Title and actions */}
      <div className="h-[calc(3.5rem+var(--safe-top))] pt-[var(--safe-top)] pl-5 pr-2 flex items-center gap-1 shrink-0">
        <div className="min-w-0 flex-1">
          {editingTitle !== null ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveTitle();
              }}
              className="flex items-center gap-1"
            >
              <input
                type="text"
                aria-label="Chat name"
                value={newTitleVal}
                onChange={(e) => setNewTitleVal(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Escape") return;
                  e.stopPropagation();
                  setEditingTitle(null);
                }}
                className="flex-1 min-w-0 h-9 -ml-3 px-3 rounded-full bg-black/[.05] dark:bg-white/[.07] text-[15px] outline-none focus:ring-2 ring-[var(--text)]"
                autoFocus
              />
              <button type="submit" aria-label="Save name" className={iconBtn}>
                <Check size={18} />
              </button>
            </form>
          ) : activeSession ? (
            <button
              onClick={() => {
                setEditingTitle(activeSession.id);
                setNewTitleVal(activeSession.title);
              }}
              title="Rename this chat"
              className="block max-w-full truncate text-left text-[17px] font-semibold tracking-[-0.01em] cursor-pointer"
            >
              {activeSession.title}
            </button>
          ) : (
            <h2 className="text-[17px] font-semibold tracking-[-0.01em]">Ask your documents</h2>
          )}
        </div>
        {!isOff && (<>
        <button
          onClick={() => createSession("New Chat", chatScope.type, chatScope.id)}
          className={iconBtn}
          aria-label="New chat"
          title="New chat"
        >
          <Plus size={19} />
        </button>
        <button
          onClick={() => setHistorySidebarOpen(!historySidebarOpen)}
          className={`${iconBtn} ${historySidebarOpen ? "bg-black/[.07] dark:bg-white/15 !text-[var(--text)]" : ""}`}
          aria-label="Chat history"
          aria-expanded={historySidebarOpen}
          title="Chat history"
        >
          <History size={18} />
        </button>
        </>)}
        <button onClick={() => setChatOpen(false)} className={iconBtn} aria-label="Close chat" title="Close chat">
          <X size={19} />
        </button>
      </div>

      {isOff ? (
        <div className="flex-1 min-h-0 overflow-y-auto grid place-items-center px-6 pb-[var(--safe-bottom)] text-center">
          <div className="max-w-xs flex flex-col items-center">
            <AssetSlot file="chat-empty.webp" className="w-44 h-44 mb-4 opacity-80" />
            <p className="font-display font-semibold text-[26px] leading-tight tracking-[-0.03em]">Taking a break</p>
            <p className="mt-2 text-[16px] leading-relaxed text-[var(--text-muted)]">{AI_OFF}</p>
          </div>
        </div>
      ) : (<>
      {/* What the answers may draw on */}
      <div className="px-5 pb-3 border-b border-[var(--line)] shrink-0 flex items-center gap-2 text-[14px] text-[var(--text-muted)]">
        <span className="shrink-0">Answers from</span>
        <div className="relative min-w-0">
          <button
            onClick={() => setScopeDropdownOpen(!scopeDropdownOpen)}
            aria-expanded={scopeDropdownOpen}
            className="h-8 max-w-full inline-flex items-center gap-1.5 rounded-full bg-black/[.05] dark:bg-white/10 hover:bg-black/[.09] dark:hover:bg-white/15 pl-3.5 pr-2.5 font-medium text-[var(--text)] cursor-pointer transition-colors"
          >
            <span className="truncate">{scopeLabel}</span>
            <ChevronDown size={15} className="shrink-0 opacity-60" />
          </button>
          {scopeDropdownOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setScopeDropdownOpen(false)} />
              <div className="absolute left-0 top-[calc(100%+6px)] w-72 max-w-[calc(100vw-7rem)] z-50 rounded-2xl bg-[var(--surface)] border border-black/5 dark:border-white/10 shadow-[0_12px_40px_-12px_rgba(0,0,0,.3)] p-1.5">
                <ScopeItem
                  label="Whole library"
                  hint="Every document that is AI ready"
                  active={chatScope.type === "ALL"}
                  onClick={() => handleScopeChange("ALL")}
                />
                <ScopeItem
                  label="This document"
                  hint={currentBook ? title(currentBook) : "Open a document first"}
                  active={chatScope.type === "DOCUMENT"}
                  disabled={!activeBookId}
                  onClick={() => handleScopeChange("DOCUMENT")}
                />
              </div>
            </>
          )}
        </div>
      </div>

      {chatError && (
        <div role="alert" className="mx-4 mt-3 rounded-2xl bg-[#E2433B]/10 text-[#a52a22] dark:text-[#ff9b94] text-[14px] pl-4 pr-1.5 py-1.5 flex justify-between items-center gap-2">
          <span>{chatError}</span>
          <button onClick={() => useAppStore.setState({ chatError: null })} aria-label="Dismiss" className="w-9 h-9 shrink-0 rounded-full grid place-items-center cursor-pointer">
            <X size={16} />
          </button>
        </div>
      )}

      {historySidebarOpen ? (
        <div className="flex-1 min-h-0 flex flex-col">
          {chatSessions.length > 6 && (
            <div className="relative mx-4 mt-4">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                aria-label="Search chats"
                placeholder="Search chats"
                value={historySearchQuery}
                onChange={(e) => setHistorySearchQuery(e.target.value)}
                className="w-full h-10 rounded-full bg-black/[.05] dark:bg-white/[.07] pl-10 pr-4 text-[14px] placeholder:text-[var(--text-muted)] outline-none focus:ring-2 ring-[var(--text)]"
              />
            </div>
          )}
          <div className="flex-1 overflow-y-auto custom-scrollbar p-2.5">
            {filteredSessions.length === 0 ? (
              <p className="py-10 text-center text-[15px] text-[var(--text-muted)]">
                {historySearchQuery ? "No chat matches your search." : "No earlier chats."}
              </p>
            ) : (
              filteredSessions.map((s) => (
                <div
                  key={s.id}
                  className={`flex items-center rounded-2xl transition-colors ${
                    s.id === activeSessionId ? "bg-black/[.06] dark:bg-white/10" : "hover:bg-black/[.035] dark:hover:bg-white/[.05]"
                  }`}
                >
                  <button
                    onClick={() => {
                      selectSession(s.id);
                      setHistorySidebarOpen(false);
                    }}
                    className="flex-1 min-w-0 px-3 py-2.5 text-left cursor-pointer"
                  >
                    <span className="block truncate text-[15px]">{s.title}</span>
                    {s.created_at && (
                      <span className="block text-[13px] text-[var(--text-muted)]">
                        {new Date(s.created_at).toLocaleDateString(undefined, { day: "numeric", month: "long" })}
                      </span>
                    )}
                  </button>
                  <button
                    onClick={() => deleteSession(s.id)}
                    className={`${iconBtn} mr-1 hover:!text-[#c62f27] dark:hover:!text-[#ff8a82]`}
                    aria-label={`Delete chat ${s.title}`}
                    title="Delete chat"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      ) : (
        <ChatMessageList
          messages={activeSession?.messages || []}
          loading={chatLoading}
          onJumpToPage={handleJumpToPage}
          onPromptClick={suggest}
        />
      )}

      {/* Composer */}
      <div className="px-4 pt-3 pb-[calc(1rem+var(--safe-bottom))] shrink-0">
        {/* An empty chat shows the same suggestions as larger cards */}
        {hasMessages && !historySidebarOpen && (
          <div className="flex gap-2 mb-2.5 -mx-4 px-4 overflow-x-auto no-scrollbar">
            {SUGGESTIONS.slice(0, 3).map(({ title: label, prompt }) => (
              <button
                key={label}
                type="button"
                onClick={() => suggest(prompt)}
                className="shrink-0 h-8 px-3.5 rounded-full bg-black/[.05] dark:bg-white/10 hover:bg-black/[.09] dark:hover:bg-white/15 text-[13px] cursor-pointer transition-colors"
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <form
          onSubmit={handleSend}
          className="flex items-end gap-2 rounded-[26px] bg-black/[.05] dark:bg-white/[.07] p-1.5 pl-5 focus-within:ring-2 ring-[var(--text)] transition-shadow"
        >
          <textarea
            ref={textareaRef}
            rows={1}
            value={inputMessage}
            onChange={(e) => setInputMessage(e.target.value)}
            onKeyDown={handleKeyDown}
            aria-label="Your question"
            placeholder="Ask a question"
            disabled={chatLoading}
            className="flex-1 min-w-0 bg-transparent resize-none py-2 text-[16px] leading-6 placeholder:text-[var(--text-muted)] outline-none max-h-32"
          />
          <button
            type="submit"
            disabled={!inputMessage.trim() || chatLoading}
            className="w-10 h-10 shrink-0 rounded-full bg-[#16150f] dark:bg-white text-white dark:text-black grid place-items-center cursor-pointer transition disabled:opacity-25 disabled:cursor-default active:scale-95"
            aria-label="Send"
            title="Send"
          >
            <ArrowUp size={19} />
          </button>
        </form>
      </div>
      </>)}
    </motion.aside>
  );
};

const ScopeItem: React.FC<{ label: string; hint: string; active: boolean; disabled?: boolean; onClick: () => void }> = ({
  label,
  hint,
  active,
  disabled,
  onClick,
}) => (
  <button
    onClick={onClick}
    disabled={disabled}
    className="w-full flex items-center gap-3 rounded-xl px-3 py-2 text-left text-[var(--text)] cursor-pointer hover:bg-black/[.04] dark:hover:bg-white/[.06] disabled:opacity-40 disabled:cursor-default"
  >
    <span className="flex-1 min-w-0">
      <span className="block text-[15px]">{label}</span>
      <span className="block truncate text-[13px] text-[var(--text-muted)]">{hint}</span>
    </span>
    {active && <Check size={16} className="shrink-0" />}
  </button>
);
