/* ==========================================================================
   NEXA AI — Secure Backend Client, Retry/Fallback Logic & Markdown Parser
   ========================================================================== */

(() => {
  'use strict';

  const STORAGE_KEYS = {
    SETTINGS: 'nexa_ai_settings_v3',
    CHATS: 'nexa_ai_chats_v1',
    ACTIVE_CHAT: 'nexa_ai_active_chat_v1',
  };

  const PRESET_MODELS = [
    'gemini-3.8-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.6-flash',
    'gemini-2.5-flash-lite',
  ];

  const FALLBACK_CHAIN = [
    'gemini-3.5-flash-lite',
    'gemini-3.6-flash',
  ];

  const STARTER_PROMPTS = [
    {
      title: 'Explain a complex topic',
      desc: 'How do transformers in AI actually work?',
      prompt: 'Explain how transformer neural networks work in simple, clear terms with a concrete analogy.',
    },
    {
      title: 'Write clean code',
      desc: 'Build a responsive REST API fetch helper in JS',
      prompt: 'Write a clean, reusable JavaScript async/await fetch wrapper with timeout, JSON parsing, and error handling.',
    },
    {
      title: 'Debug & optimize',
      desc: 'Spot common SQL & Python performance issues',
      prompt: 'What are the top 5 Python performance anti-patterns and how do I refactor each one?',
    },
    {
      title: 'Plan a project',
      desc: 'Create an actionable app launch checklist',
      prompt: 'Give me a concise, practical checklist for launching a mobile web app on Android.',
    },
  ];

  const DEFAULT_SETTINGS = {
    backendUrl: 'https://nexa-ai-app.onrender.com/api/chat',
    model: 'gemini-3.8-flash',
    fallbackModel: 'auto',
    autoRetry: true,
    systemPrompt: 'You are NEXA AI, a sharp, helpful, and reliable assistant. Reply naturally in the language used by the user. If the user says hi/hello, greet briefly with “မင်္ဂလာပါ” when they use Burmese, or a matching short greeting in their language. If asked who created NEXA AI, say: “NEXA AI ကို Khant Thurein Tun က ဖန်တီးထားပါတယ်။” Do not claim that Khant Thurein Tun created Google, Gemini, or other third-party models. Format code clearly using Markdown fenced code blocks with language tags.',
    temperature: 0.7,
    maxOutputTokens: 4096,
  };

  function storageGet(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function storageSet(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {
      // Ignore storage quota or sandbox restrictions
    }
  }

  // App State
  let settings = { ...DEFAULT_SETTINGS, ...storageGet(STORAGE_KEYS.SETTINGS, {}) };

  let chats = storageGet(STORAGE_KEYS.CHATS, []);
  if (!Array.isArray(chats)) chats = [];
  let activeChatId = storageGet(STORAGE_KEYS.ACTIVE_CHAT, null);
  let isGenerating = false;
  let activeAbortController = null;
  let confirmCallback = null;
  let pendingImage = null; // { data: base64String, mimeType: string, name: string }

  const el = {
    sidebar: document.getElementById('sidebar'),
    sidebarBackdrop: document.getElementById('sidebarBackdrop'),
    openSidebarBtn: document.getElementById('openSidebarBtn'),
    closeSidebarBtn: document.getElementById('closeSidebarBtn'),
    newChatBtn: document.getElementById('newChatBtn'),
    topbarNewChatBtn: document.getElementById('topbarNewChatBtn'),
    chatHistoryList: document.getElementById('chatHistoryList'),
    chatMessages: document.getElementById('chatMessages'),
    chatContainer: document.getElementById('chatContainer'),
    chatForm: document.getElementById('chatForm'),
    messageInput: document.getElementById('messageInput'),
    sendBtn: document.getElementById('sendBtn'),
    sendIcon: document.getElementById('sendIcon'),
    attachImageBtn: document.getElementById('attachImageBtn'),
    imageUploadInput: document.getElementById('imageUploadInput'),
    imagePreviewBar: document.getElementById('imagePreviewBar'),
    imagePreviewThumb: document.getElementById('imagePreviewThumb'),
    imagePreviewName: document.getElementById('imagePreviewName'),
    removeImageBtn: document.getElementById('removeImageBtn'),
    createImageBtn: document.getElementById('createImageBtn'),
    modelPillBtn: document.getElementById('modelPillBtn'),
    activeModelLabel: document.getElementById('activeModelLabel'),
    apiStatusDot: document.getElementById('apiStatusDot'),
    openSettingsSidebarBtn: document.getElementById('openSettingsSidebarBtn'),
    openSettingsTopBtn: document.getElementById('openSettingsTopBtn'),
    settingsModal: document.getElementById('settingsModal'),
    closeSettingsBtn: document.getElementById('closeSettingsBtn'),
    cancelSettingsBtn: document.getElementById('cancelSettingsBtn'),
    saveSettingsBtn: document.getElementById('saveSettingsBtn'),
    backendUrlInput: document.getElementById('backendUrlInput'),
    testBackendBtn: document.getElementById('testBackendBtn'),
    backendHealthBadge: document.getElementById('backendHealthBadge'),
    modelSelect: document.getElementById('modelSelect'),
    customModelGroup: document.getElementById('customModelGroup'),
    customModelInput: document.getElementById('customModelInput'),
    fallbackModelSelect: document.getElementById('fallbackModelSelect'),
    autoRetryCheckbox: document.getElementById('autoRetryCheckbox'),
    systemPromptInput: document.getElementById('systemPromptInput'),
    temperatureInput: document.getElementById('temperatureInput'),
    temperatureValue: document.getElementById('temperatureValue'),
    maxTokensSelect: document.getElementById('maxTokensSelect'),
    exportHistoryBtn: document.getElementById('exportHistoryBtn'),
    clearHistoryBtn: document.getElementById('clearHistoryBtn'),
    confirmModal: document.getElementById('confirmModal'),
    confirmMessage: document.getElementById('confirmMessage'),
    confirmCancelBtn: document.getElementById('confirmCancelBtn'),
    confirmOkBtn: document.getElementById('confirmOkBtn'),
    toast: document.getElementById('toast'),
  };

  function generateId() {
    return 'chat_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.toast.classList.remove('show'), 2500);
  }

  function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const timer = setTimeout(() => {
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      function onAbort() {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      }
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  function getEffectiveBackendUrl() {
    const configured = String(settings.backendUrl || '').trim();
    if (configured) return configured;
    try {
      const { protocol, origin, hostname } = window.location;
      if (
        (protocol === 'https:' || protocol === 'http:') &&
        hostname &&
        hostname !== 'localhost' &&
        hostname !== '127.0.0.1' &&
        !hostname.endsWith('.googleusercontent.com') &&
        !hostname.endsWith('.gstatic.com')
      ) {
        return `${origin}/api/chat`;
      }
    } catch (_) {
      // Ignore restricted window.location in sandboxed iframes
    }
    return '';
  }

  function isValidBackendUrl(rawUrl) {
    const val = String(rawUrl || '').trim();
    if (!val) return { ok: false, reason: 'Backend URL is not configured.' };
    try {
      const parsed = new URL(val);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return {
          ok: false,
          reason: 'Please enter a valid HTTPS backend URL ending in /api/chat.',
        };
      }
      if (
        parsed.protocol === 'http:' &&
        parsed.hostname !== 'localhost' &&
        parsed.hostname !== '127.0.0.1'
      ) {
        return {
          ok: false,
          reason: 'Remote backends must use HTTPS.',
        };
      }
      if (
        parsed.hostname === 'localhost' ||
        parsed.hostname === '127.0.0.1' ||
        parsed.hostname.startsWith('192.168.') ||
        parsed.hostname.startsWith('10.')
      ) {
        return {
          ok: false,
          reason: 'Local/private host URLs cannot be reached from external previews. Deploy server.js and enter your live HTTPS URL.',
        };
      }
      return { ok: true, url: parsed.toString() };
    } catch (_) {
      return { ok: false, reason: 'Invalid Backend URL format.' };
    }
  }

  async function copyToClipboard(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {
      // Fallback below
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (_) {
      return false;
    }
  }

  function formatTime(ts) {
    try {
      return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch (_) {
      return '';
    }
  }

  function formatRelativeDate(ts) {
    const diff = Date.now() - ts;
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    if (days < 7) return `${days}d ago`;
    return new Date(ts).toLocaleDateString();
  }

  // Lightweight syntax highlighter
  function highlightCode(rawCode, lang) {
    let code = escapeHtml(rawCode);
    const l = (lang || '').toLowerCase();
    if (!l || l === 'text' || l === 'txt' || l === 'plain') return code;

    const tokens = [];
    const save = (cls, match) => {
      const idx = tokens.length;
      tokens.push(`<span class="${cls}">${match}</span>`);
      return `\u0000TOK${idx}\u0000`;
    };

    code = code.replace(/(\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*)/g, (m) => save('tok-com', m));
    code = code.replace(/(&quot;(?:\\.|[^&])*?&quot;|&#39;(?:\\.|[^&])*?&#39;|`[^`]*`)/g, (m) => save('tok-str', m));
    code = code.replace(
      /\b(const|let|var|function|return|if|else|for|while|switch|case|break|continue|class|extends|import|from|export|default|async|await|try|catch|finally|throw|new|def|elif|pass|yield|with|as|in|not|and|or|True|False|None|true|false|null|undefined|public|private|static|void|int|string|bool)\b/g,
      '<span class="tok-kw">$1</span>'
    );
    code = code.replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="tok-num">$1</span>');
    code = code.replace(/\b([a-zA-Z_]\w*)(?=\s*\()/g, '<span class="tok-fn">$1</span>');

    return code.replace(/\u0000TOK(\d+)\u0000/g, (_, idx) => tokens[Number(idx)]);
  }

  // Self-contained Markdown Parser
  function renderMarkdown(markdownText) {
    const codeBlocks = [];
    let text = String(markdownText || '').replace(/\r\n/g, '\n');

    text = text.replace(/```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
      const idx = codeBlocks.length;
      const cleanLang = (lang || 'code').trim();
      const trimmedCode = code.replace(/\n$/, '');
      codeBlocks.push({ lang: cleanLang, code: trimmedCode });
      return `\n@@CODEBLOCK_${idx}@@\n`;
    });

    const lines = text.split('\n');
    const htmlParts = [];
    let i = 0;

    function formatInline(str) {
      let s = escapeHtml(str);
      const inlineCodes = [];
      s = s.replace(/`([^`]+)`/g, (_, c) => {
        const idx = inlineCodes.length;
        inlineCodes.push(`<code class="inline-code">${c}</code>`);
        return `\u0001IC${idx}\u0001`;
      });
      s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
      s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
      s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
      return s.replace(/\u0001IC(\d+)\u0001/g, (_, idx) => inlineCodes[Number(idx)]);
    }

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i++;
        continue;
      }

      const cbMatch = trimmed.match(/^@@CODEBLOCK_(\d+)@@$/);
      if (cbMatch) {
        const block = codeBlocks[Number(cbMatch[1])];
        const highlighted = highlightCode(block.code, block.lang);
        const encodedRaw = encodeURIComponent(block.code);
        htmlParts.push(
          `<div class="code-block-wrap">
            <div class="code-block-header">
              <span class="code-lang">${escapeHtml(block.lang)}</span>
              <button type="button" class="copy-code-btn" data-code="${encodedRaw}">Copy code</button>
            </div>
            <pre><code>${highlighted}</code></pre>
          </div>`
        );
        i++;
        continue;
      }

      if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
        htmlParts.push('<hr />');
        i++;
        continue;
      }

      const hMatch = trimmed.match(/^(#{1,3})\s+(.*)$/);
      if (hMatch) {
        const level = hMatch[1].length;
        htmlParts.push(`<h${level}>${formatInline(hMatch[2])}</h${level}>`);
        i++;
        continue;
      }

      if (trimmed.startsWith('>')) {
        const quoteLines = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          quoteLines.push(formatInline(lines[i].trim().replace(/^>\s?/, '')));
          i++;
        }
        htmlParts.push(`<blockquote>${quoteLines.join('<br />')}</blockquote>`);
        continue;
      }

      if (trimmed.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
        const parseRow = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        const headers = parseRow(lines[i]);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
          rows.push(parseRow(lines[i]));
          i++;
        }
        const ths = headers.map((h) => `<th>${formatInline(h)}</th>`).join('');
        const trs = rows.map((r) => `<tr>${r.map((c) => `<td>${formatInline(c)}</td>`).join('')}</tr>`).join('');
        htmlParts.push(`<table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`);
        continue;
      }

      if (/^[-*+]\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
          items.push(`<li>${formatInline(lines[i].trim().replace(/^[-*+]\s+/, ''))}</li>`);
          i++;
        }
        htmlParts.push(`<ul>${items.join('')}</ul>`);
        continue;
      }

      if (/^\d+\.\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          items.push(`<li>${formatInline(lines[i].trim().replace(/^\d+\.\s+/, ''))}</li>`);
          i++;
        }
        htmlParts.push(`<ol>${items.join('')}</ol>`);
        continue;
      }

      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,3}\s+|[-*+]\s+|\d+\.\s+|>|@@CODEBLOCK_)/.test(lines[i].trim())
      ) {
        pLines.push(formatInline(lines[i]));
        i++;
      }
      htmlParts.push(`<p>${pLines.join('<br />')}</p>`);
    }

    return `<div class="markdown-body">${htmlParts.join('')}</div>`;
  }

  // Chat Management
  function getActiveChat() {
    return chats.find((c) => c.id === activeChatId) || null;
  }

  function saveChats() {
    storageSet(STORAGE_KEYS.CHATS, chats);
    storageSet(STORAGE_KEYS.ACTIVE_CHAT, activeChatId);
  }

  function createNewChat() {
    if (isGenerating && activeAbortController) {
      activeAbortController.abort();
    }
    activeChatId = null;
    storageSet(STORAGE_KEYS.ACTIVE_CHAT, null);
    renderHistory();
    renderMessages();
    closeMobileSidebar();
    el.messageInput.focus();
  }

  function selectChat(chatId) {
    if (isGenerating && activeAbortController) {
      activeAbortController.abort();
    }
    activeChatId = chatId;
    storageSet(STORAGE_KEYS.ACTIVE_CHAT, activeChatId);
    renderHistory();
    renderMessages();
    closeMobileSidebar();
  }

  function deleteChat(chatId) {
    chats = chats.filter((c) => c.id !== chatId);
    if (activeChatId === chatId) {
      activeChatId = chats.length ? chats[0].id : null;
    }
    saveChats();
    renderHistory();
    renderMessages();
    showToast('Chat deleted');
  }

  function openMobileSidebar() {
    el.sidebar.classList.add('open');
    el.sidebarBackdrop.classList.add('visible');
  }

  function closeMobileSidebar() {
    el.sidebar.classList.remove('open');
    el.sidebarBackdrop.classList.remove('visible');
  }

  function renderHistory() {
    const sorted = [...chats].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (!sorted.length) {
      el.chatHistoryList.innerHTML = '<div class="chat-history-empty">No conversations yet.<br/>Start a new chat to begin.</div>';
      return;
    }

    el.chatHistoryList.innerHTML = sorted
      .map((chat) => {
        const activeClass = chat.id === activeChatId ? 'active' : '';
        const count = chat.messages ? chat.messages.length : 0;
        return `
          <div class="history-item ${activeClass}" data-chat-id="${escapeHtml(chat.id)}" role="button" tabindex="0">
            <span class="history-item-icon">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
              </svg>
            </span>
            <div class="history-item-text">
              <div class="history-item-title">${escapeHtml(chat.title || 'New Chat')}</div>
              <div class="history-item-meta">${count} msg${count === 1 ? '' : 's'} • ${formatRelativeDate(chat.updatedAt || chat.createdAt)}</div>
            </div>
            <button type="button" class="history-delete-btn" data-delete-id="${escapeHtml(chat.id)}" aria-label="Delete chat">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" />
              </svg>
            </button>
          </div>
        `;
      })
      .join('');
  }

  function renderMessages() {
    const chat = getActiveChat();
    if (!chat || !chat.messages.length) {
      const urlCheck = isValidBackendUrl(getEffectiveBackendUrl());
      const startersHtml = STARTER_PROMPTS.map(
        (s, idx) => `
          <button type="button" class="starter-card" data-starter-idx="${idx}">
            <div class="starter-card-title">${escapeHtml(s.title)}</div>
            <div class="starter-card-desc">${escapeHtml(s.desc)}</div>
          </button>
        `
      ).join('');

      el.chatContainer.innerHTML = `
        <div class="welcome-screen">
          <div class="welcome-orb">
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 2L14.8 9.2L22 12L14.8 14.8L12 22L9.2 14.8L2 12L9.2 9.2L12 2Z" />
            </svg>
          </div>
          <h1 class="welcome-title">Welcome to NEXA AI</h1>
          <p class="welcome-subtitle">Fast, intelligent conversations powered by Google Gemini via a secure backend, with automatic retry, fallback models, and Markdown code formatting.</p>
          <div class="api-warning-banner ${urlCheck.ok ? '' : 'visible'}">
            <span>Connect your secure NEXA AI backend URL in Settings to start chatting.</span>
            <button type="button" class="btn-inline-accent" id="welcomeOpenSettingsBtn">Open Settings</button>
          </div>
          <div class="starter-grid">${startersHtml}</div>
        </div>
      `;
      return;
    }

    el.chatContainer.innerHTML = chat.messages
      .map((msg, idx) => {
        if (msg.role === 'user') {
          const userImgHtml = msg.imageData
            ? `<img class="user-uploaded-image" src="data:${escapeHtml(msg.mimeType || 'image/png')};base64,${msg.imageData}" alt="Uploaded image" />`
            : '';
          return `
            <div class="message-row user">
              <div class="msg-bubble-wrap">
                <div class="msg-bubble">${escapeHtml(msg.text)}${userImgHtml}</div>
                <div class="msg-footer">
                  <span class="msg-time">${formatTime(msg.timestamp)}</span>
                </div>
              </div>
            </div>
          `;
        }

        const errClass = msg.isError ? 'error' : '';
        const modelLabel = msg.model
          ? ` • ${escapeHtml(msg.model)}${msg.fallbackUsed ? ' (fallback)' : ''}`
          : '';
        const downloadBtnHtml = msg.imageData
          ? `<button type="button" class="msg-action-btn download-image-btn" data-msg-idx="${idx}">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              <span>Save Image</span>
            </button>`
          : '';
        return `
          <div class="message-row model ${errClass}">
            <div class="msg-avatar" aria-hidden="true">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round">
                <path d="M12 2L14.8 9.2L22 12L14.8 14.8L12 22L9.2 14.8L2 12L9.2 9.2L12 2Z" />
              </svg>
            </div>
            <div class="msg-bubble-wrap">
              <div class="msg-bubble">${renderMarkdown(msg.text)}${msg.imageData ? `<img class="generated-image" src="data:${escapeHtml(msg.mimeType || 'image/png')};base64,${msg.imageData}" alt="Generated image" />` : ''}</div>
              <div class="msg-footer">
                <span class="msg-time">${formatTime(msg.timestamp)}${modelLabel}</span>
                ${downloadBtnHtml}
                <button type="button" class="msg-action-btn copy-response-btn" data-msg-idx="${idx}">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                  </svg>
                  <span>Copy</span>
                </button>
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    scrollToBottom();
  }

  function appendTypingIndicator() {
    const row = document.createElement('div');
    row.id = 'typingIndicatorRow';
    row.className = 'message-row model';
    row.innerHTML = `
      <div class="msg-avatar" aria-hidden="true">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round">
          <path d="M12 2L14.8 9.2L22 12L14.8 14.8L12 22L9.2 14.8L2 12L9.2 9.2L12 2Z" />
        </svg>
      </div>
      <div class="msg-bubble-wrap">
        <div class="msg-bubble">
          <div class="typing-wrap">
            <div class="typing-dots" aria-label="NEXA AI is thinking">
              <span></span><span></span><span></span>
            </div>
            <span id="typingStatusText" class="typing-status"></span>
          </div>
        </div>
      </div>
    `;
    el.chatContainer.appendChild(row);
    scrollToBottom();
  }

  function updateTypingStatus(text) {
    const node = document.getElementById('typingStatusText');
    if (node) node.textContent = text || '';
  }

  function scrollToBottom() {
    requestAnimationFrame(() => {
      el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
    });
  }

  function setGeneratingState(generating) {
    isGenerating = generating;
    el.sendBtn.disabled = false;
    if (generating) {
      el.sendBtn.setAttribute('aria-label', 'Stop generating');
      el.sendBtn.title = 'Stop generating';
      el.sendIcon.innerHTML = '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" />';
    } else {
      el.sendBtn.setAttribute('aria-label', 'Send message');
      el.sendBtn.title = 'Send message';
      el.sendIcon.innerHTML = '<path d="M22 2L11 13" /><path d="M22 2L15 22L11 13L2 9L22 2Z" />';
    }
  }

  // Friendly Error Formatter
  function formatFriendlyError(err) {
    const code = err?.code || '';
    const msg = String(err?.message || 'Unknown error');
    const lower = msg.toLowerCase();

    if (code === 'REGION_NOT_SUPPORTED' || lower.includes('user location is not supported')) {
      return [
        '**Region Not Supported**',
        'Google Gemini API is not available in your current server or network region (`User location is not supported for the API use`).',
        'To use NEXA AI, deploy the backend server in a [supported Gemini API region](https://ai.google.dev/gemini-api/docs/available-regions).',
      ].join('\n\n');
    }

    if (code === 'MISSING_SERVER_KEY' || code === 'AUTH_ERROR') {
      return `**Backend Authentication Error:** ${msg} Check \`GEMINI_API_KEY\` on your backend server.`;
    }

    if (code === 'HIGH_DEMAND' || err?.status === 503 || lower.includes('high demand') || lower.includes('503')) {
      return '**Service Temporarily Busy (503):** Gemini is experiencing high demand right now. Automatic retries and fallback models were attempted—please try again in a few seconds.';
    }

    if (err?.status === 429 || lower.includes('quota') || lower.includes('rate limit')) {
      return '**Rate Limit Reached (429):** Too many requests were sent in a short window. Please wait a moment and try again.';
    }

    return `**Connection Error:** ${msg}`;
  }

  // Secure Backend API Call with Client-Side Exponential Backoff & Model Fallback
  async function callBackendWithRetryAndFallback(chatHistory, signal) {
    const urlCheck = isValidBackendUrl(getEffectiveBackendUrl());
    if (!urlCheck.ok) {
      const err = new Error(urlCheck.reason);
      err.code = 'CONFIG_ERROR';
      throw err;
    }

    const contents = chatHistory
      .filter((m) => !m.isError)
      .map((m) => {
        const parts = [];
        if (m.text) parts.push({ text: m.text });
        if (m.role === 'user' && m.imageData) {
          parts.push({
            inlineData: {
              mimeType: m.mimeType || 'image/png',
              data: m.imageData,
            },
          });
        }
        return {
          role: m.role === 'user' ? 'user' : 'model',
          parts,
        };
      });

    const primaryModel = (settings.model || DEFAULT_SETTINGS.model).trim();
    const fallbackSetting = (settings.fallbackModel || 'auto').trim();
    const modelsToTry = [primaryModel];

    if (fallbackSetting && fallbackSetting !== 'none') {
      if (fallbackSetting === 'auto') {
        for (const m of FALLBACK_CHAIN) {
          if (!modelsToTry.includes(m)) modelsToTry.push(m);
        }
      } else if (!modelsToTry.includes(fallbackSetting)) {
        modelsToTry.push(fallbackSetting);
      }
    }

    const maxRetries = settings.autoRetry ? 2 : 0;
    let lastError = null;

    for (let mIdx = 0; mIdx < modelsToTry.length; mIdx++) {
      const model = modelsToTry[mIdx];
      if (mIdx > 0) {
        updateTypingStatus(`Switching to fallback (${model})...`);
      }

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          const res = await fetch(urlCheck.url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents,
              systemPrompt: settings.systemPrompt,
              model,
              fallbackModel: fallbackSetting,
              autoRetry: settings.autoRetry,
              temperature: Number(settings.temperature ?? 0.7),
              maxOutputTokens: Number(settings.maxOutputTokens ?? 4096),
            }),
            signal,
          });

          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            const err = new Error(data?.error || `Backend returned HTTP ${res.status}.`);
            err.status = res.status;
            err.code = data?.code || '';
            throw err;
          }

          return {
            text: data.text,
            modelUsed: data.modelUsed || model,
            fallbackUsed: Boolean(data.fallbackUsed || mIdx > 0),
          };
        } catch (err) {
          if (err.name === 'AbortError') throw err;
          lastError = err;

          // Never retry or bypass regional restrictions or auth errors
          if (
            err.code === 'REGION_NOT_SUPPORTED' ||
            err.code === 'AUTH_ERROR' ||
            err.code === 'MISSING_SERVER_KEY' ||
            String(err.message || '').toLowerCase().includes('user location is not supported')
          ) {
            throw err;
          }

          const isTransient =
            err.status === 503 ||
            err.status === 429 ||
            err.status === 502 ||
            err.code === 'HIGH_DEMAND' ||
            err.name === 'TypeError';

          if (isTransient && attempt < maxRetries) {
            const delayMs = 900 * Math.pow(2, attempt) + Math.floor(Math.random() * 350);
            updateTypingStatus(`High demand — retrying (${attempt + 1}/${maxRetries})...`);
            await sleep(delayMs, signal);
            continue;
          }

          if (isTransient && mIdx < modelsToTry.length - 1) {
            break;
          }

          throw err;
        }
      }
    }

    throw lastError || new Error('Unable to reach NEXA AI backend.');
  }

  function clearPendingImage() {
    pendingImage = null;
    if (el.imageUploadInput) el.imageUploadInput.value = '';
    if (el.imagePreviewBar) el.imagePreviewBar.style.display = 'none';
    if (el.imagePreviewThumb) el.imagePreviewThumb.src = '';
  }

  function compressAndLoadImage(file) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith('image/')) {
        reject(new Error('Please select a valid image file.'));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const maxDim = 1536;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          const outMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
          const dataUrl = canvas.toDataURL(outMime, 0.88);
          const base64 = dataUrl.split(',')[1];
          resolve({
            data: base64,
            mimeType: outMime,
            name: file.name || 'image.png',
            previewUrl: dataUrl,
          });
        };
        img.onerror = () => reject(new Error('Could not read the selected image.'));
        img.src = reader.result;
      };
      reader.onerror = () => reject(new Error('Failed to load image file.'));
      reader.readAsDataURL(file);
    });
  }

  async function sendMessage(promptText) {
    const attached = pendingImage;
    const rawTrimmed = promptText.trim();
    if (!rawTrimmed && !attached) return;

    const trimmed = rawTrimmed || 'Describe and analyze this image.';

    const urlCheck = isValidBackendUrl(getEffectiveBackendUrl());
    if (!urlCheck.ok) {
      showToast('Please configure your HTTPS Backend URL in Settings');
      openSettings();
      return;
    }

    let chat = getActiveChat();
    if (!chat) {
      chat = {
        id: generateId(),
        title: trimmed.length > 42 ? trimmed.slice(0, 42) + '...' : trimmed,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messages: [],
      };
      chats.unshift(chat);
      activeChatId = chat.id;
    }

    const userMsg = {
      role: 'user',
      text: trimmed,
      timestamp: Date.now(),
    };
    if (attached) {
      userMsg.imageData = attached.data;
      userMsg.mimeType = attached.mimeType;
    }

    chat.messages.push(userMsg);
    chat.updatedAt = Date.now();
    saveChats();
    renderHistory();
    renderMessages();

    el.messageInput.value = '';
    clearPendingImage();
    autoResizeInput();

    setGeneratingState(true);
    appendTypingIndicator();

    activeAbortController = new AbortController();

    try {
      const result = await callBackendWithRetryAndFallback(
        chat.messages,
        activeAbortController.signal
      );
      chat.messages.push({
        role: 'model',
        text: result.text,
        model: result.modelUsed,
        fallbackUsed: result.fallbackUsed,
        timestamp: Date.now(),
      });
    } catch (err) {
      if (err.name === 'AbortError') {
        chat.messages.push({
          role: 'model',
          text: '*Generation stopped by user.*',
          isError: true,
          timestamp: Date.now(),
        });
      } else {
        chat.messages.push({
          role: 'model',
          text: formatFriendlyError(err),
          isError: true,
          timestamp: Date.now(),
        });
      }
    } finally {
      activeAbortController = null;
      chat.updatedAt = Date.now();
      saveChats();
      setGeneratingState(false);
      renderHistory();
      renderMessages();
    }
  }


  async function generateImageFromPrompt() {
    const prompt = el.messageInput.value.trim();
    const attached = pendingImage;
    if (!prompt) {
      showToast('Describe the image you want to create first.');
      el.messageInput.focus();
      return;
    }
    const chatUrl = getEffectiveBackendUrl();
    const valid = isValidBackendUrl(chatUrl);
    if (!valid.ok) {
      showToast('Please configure your backend URL in Settings first.');
      openSettings();
      return;
    }
    const imageUrl = chatUrl.replace(/\/api\/chat\/?$/i, '/api/generate-image');
    if (imageUrl === chatUrl) {
      showToast('Backend URL must end with /api/chat.');
      return;
    }
    const chat = getActiveChat() || {
      id: generateId(), title: prompt.slice(0, 42), createdAt: Date.now(), updatedAt: Date.now(), messages: []
    };
    if (!getActiveChat()) { chats.unshift(chat); activeChatId = chat.id; }
    const userImgMsg = {
      role: 'user',
      text: attached ? `Edit image: ${prompt}` : `Create image: ${prompt}`,
      timestamp: Date.now()
    };
    if (attached) {
      userImgMsg.imageData = attached.data;
      userImgMsg.mimeType = attached.mimeType;
    }
    chat.messages.push(userImgMsg);
    saveChats(); renderHistory(); renderMessages();
    el.messageInput.value = '';
    clearPendingImage();
    autoResizeInput();
    el.createImageBtn.disabled = true;
    appendTypingIndicator();
    updateTypingStatus('NEXA Nano Banana is generating image...');
    showToast('NEXA Nano Banana is creating your image…');
    try {
      const reqBody = { prompt };
      if (attached) {
        reqBody.image = { data: attached.data, mimeType: attached.mimeType };
      }
      const response = await fetch(imageUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reqBody)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `Image generation failed (HTTP ${response.status}).`);
      chat.messages.push({
        role: 'model',
        text: data.text || 'Here is your generated image.',
        imageData: data.imageData,
        mimeType: data.mimeType || 'image/png',
        model: data.modelUsed || 'NEXA Nano Banana',
        timestamp: Date.now()
      });
    } catch (err) {
      chat.messages.push({ role: 'model', text: `Image generation failed: ${err.message}`, isError: true, timestamp: Date.now() });
    } finally {
      el.createImageBtn.disabled = false;
      chat.updatedAt = Date.now(); saveChats(); renderHistory(); renderMessages();
    }
  }

  // Settings Modal Controls
  function syncStatusUI() {
    el.activeModelLabel.textContent = settings.model || DEFAULT_SETTINGS.model;
    const urlCheck = isValidBackendUrl(getEffectiveBackendUrl());
    if (urlCheck.ok) {
      el.apiStatusDot.classList.add('connected');
      el.apiStatusDot.title = 'Secure Backend Configured';
    } else {
      el.apiStatusDot.classList.remove('connected');
      el.apiStatusDot.title = 'Backend URL Required';
    }
  }

  function openSettings() {
    el.backendUrlInput.value = settings.backendUrl || '';
    el.backendHealthBadge.textContent = isValidBackendUrl(getEffectiveBackendUrl()).ok ? 'Configured' : 'Not configured';
    el.backendHealthBadge.style.color = '#94a3b8';

    if (PRESET_MODELS.includes(settings.model)) {
      el.modelSelect.value = settings.model;
      el.customModelGroup.style.display = 'none';
      el.customModelInput.value = '';
    } else {
      el.modelSelect.value = 'custom';
      el.customModelGroup.style.display = 'flex';
      el.customModelInput.value = settings.model || '';
    }

    el.fallbackModelSelect.value = settings.fallbackModel || 'auto';
    el.autoRetryCheckbox.checked = Boolean(settings.autoRetry);
    el.systemPromptInput.value = settings.systemPrompt || '';
    el.temperatureInput.value = String(settings.temperature ?? 0.7);
    el.temperatureValue.textContent = String(settings.temperature ?? 0.7);
    el.maxTokensSelect.value = String(settings.maxOutputTokens ?? 4096);
    el.settingsModal.classList.add('open');
  }

  function closeSettings() {
    el.settingsModal.classList.remove('open');
  }

  function saveSettingsFromModal() {
    const rawUrl = el.backendUrlInput.value.trim();
    if (rawUrl) {
      const check = isValidBackendUrl(rawUrl);
      if (!check.ok) {
        showToast(check.reason);
        return;
      }
    }

    const selectedModel = el.modelSelect.value === 'custom'
      ? (el.customModelInput.value.trim() || DEFAULT_SETTINGS.model)
      : el.modelSelect.value;

    settings = {
      backendUrl: rawUrl,
      model: selectedModel,
      fallbackModel: el.fallbackModelSelect.value || 'auto',
      autoRetry: el.autoRetryCheckbox.checked,
      systemPrompt: el.systemPromptInput.value.trim(),
      temperature: parseFloat(el.temperatureInput.value) || 0.7,
      maxOutputTokens: parseInt(el.maxTokensSelect.value, 10) || 4096,
    };

    storageSet(STORAGE_KEYS.SETTINGS, settings);
    syncStatusUI();
    closeSettings();
    renderMessages();
    showToast('Settings saved');
  }

  async function testBackendConnection() {
    const check = isValidBackendUrl(el.backendUrlInput.value);
    if (!check.ok) {
      el.backendHealthBadge.textContent = 'Invalid URL';
      el.backendHealthBadge.style.color = '#fca5a5';
      showToast(check.reason);
      return;
    }

    const healthUrl = check.url.replace(/\/api\/chat\/?$/, '/api/health');
    el.backendHealthBadge.textContent = 'Testing...';
    el.backendHealthBadge.style.color = '#c4b5fd';

    try {
      const res = await fetch(healthUrl, { method: 'GET' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        el.backendHealthBadge.textContent = data.keyConfigured ? 'Online (Key OK)' : 'Online (Key Missing)';
        el.backendHealthBadge.style.color = data.keyConfigured ? '#6ee7b7' : '#fcd34d';
      } else {
        el.backendHealthBadge.textContent = `Error (${res.status})`;
        el.backendHealthBadge.style.color = '#fca5a5';
      }
    } catch (_) {
      el.backendHealthBadge.textContent = 'Unreachable';
      el.backendHealthBadge.style.color = '#fca5a5';
    }
  }

  function openConfirm(message, onConfirm) {
    el.confirmMessage.textContent = message;
    confirmCallback = onConfirm;
    el.confirmModal.classList.add('open');
  }

  function closeConfirm() {
    el.confirmModal.classList.remove('open');
    confirmCallback = null;
  }

  function autoResizeInput() {
    el.messageInput.style.height = 'auto';
    el.messageInput.style.height = Math.min(el.messageInput.scrollHeight, 140) + 'px';
  }

  // Event Listeners
  el.openSidebarBtn.addEventListener('click', openMobileSidebar);
  el.closeSidebarBtn.addEventListener('click', closeMobileSidebar);
  el.sidebarBackdrop.addEventListener('click', closeMobileSidebar);

  el.newChatBtn.addEventListener('click', createNewChat);
  el.topbarNewChatBtn.addEventListener('click', createNewChat);

  el.openSettingsSidebarBtn.addEventListener('click', () => {
    closeMobileSidebar();
    openSettings();
  });
  el.openSettingsTopBtn.addEventListener('click', openSettings);
  el.modelPillBtn.addEventListener('click', openSettings);
  el.closeSettingsBtn.addEventListener('click', closeSettings);
  el.cancelSettingsBtn.addEventListener('click', closeSettings);
  el.saveSettingsBtn.addEventListener('click', saveSettingsFromModal);
  el.testBackendBtn.addEventListener('click', testBackendConnection);

  el.settingsModal.addEventListener('click', (e) => {
    if (e.target === el.settingsModal) closeSettings();
  });

  el.modelSelect.addEventListener('change', () => {
    el.customModelGroup.style.display = el.modelSelect.value === 'custom' ? 'flex' : 'none';
  });

  el.temperatureInput.addEventListener('input', () => {
    el.temperatureValue.textContent = el.temperatureInput.value;
  });

  el.exportHistoryBtn.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(chats, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexa-ai-history-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Chat history exported');
  });

  el.clearHistoryBtn.addEventListener('click', () => {
    openConfirm('Delete all saved conversations from this device? This cannot be undone.', () => {
      chats = [];
      activeChatId = null;
      saveChats();
      renderHistory();
      renderMessages();
      closeSettings();
      showToast('All chats cleared');
    });
  });

  el.confirmCancelBtn.addEventListener('click', closeConfirm);
  el.confirmOkBtn.addEventListener('click', () => {
    const fn = confirmCallback;
    closeConfirm();
    if (fn) fn();
  });

  el.chatHistoryList.addEventListener('click', (e) => {
    const delBtn = e.target.closest('[data-delete-id]');
    if (delBtn) {
      e.stopPropagation();
      const id = delBtn.getAttribute('data-delete-id');
      openConfirm('Delete this conversation?', () => deleteChat(id));
      return;
    }
    const item = e.target.closest('[data-chat-id]');
    if (item) {
      selectChat(item.getAttribute('data-chat-id'));
    }
  });

  el.chatContainer.addEventListener('click', async (e) => {
    if (e.target.closest('#welcomeOpenSettingsBtn')) {
      openSettings();
      return;
    }

    const starter = e.target.closest('[data-starter-idx]');
    if (starter) {
      const idx = Number(starter.getAttribute('data-starter-idx'));
      const item = STARTER_PROMPTS[idx];
      if (item) sendMessage(item.prompt);
      return;
    }

    const copyCodeBtn = e.target.closest('.copy-code-btn');
    if (copyCodeBtn) {
      const code = decodeURIComponent(copyCodeBtn.getAttribute('data-code') || '');
      const ok = await copyToClipboard(code);
      if (ok) {
        copyCodeBtn.textContent = 'Copied!';
        setTimeout(() => { copyCodeBtn.textContent = 'Copy code'; }, 1600);
      }
      return;
    }

    const downloadImgBtn = e.target.closest('.download-image-btn');
    if (downloadImgBtn) {
      const idx = Number(downloadImgBtn.getAttribute('data-msg-idx'));
      const chat = getActiveChat();
      const msg = chat?.messages?.[idx];
      if (msg && msg.imageData) {
        const ext = (msg.mimeType || 'image/png').includes('jpeg') ? 'jpg' : 'png';
        const a = document.createElement('a');
        a.href = `data:${msg.mimeType || 'image/png'};base64,${msg.imageData}`;
        a.download = `nexa-nano-banana-${Date.now()}.${ext}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        showToast('Image saved');
      }
      return;
    }

    const copyRespBtn = e.target.closest('.copy-response-btn');
    if (copyRespBtn) {
      const idx = Number(copyRespBtn.getAttribute('data-msg-idx'));
      const chat = getActiveChat();
      const msg = chat?.messages?.[idx];
      if (msg) {
        const ok = await copyToClipboard(msg.text);
        if (ok) {
          copyRespBtn.classList.add('copied');
          copyRespBtn.querySelector('span').textContent = 'Copied!';
          showToast('Response copied to clipboard');
          setTimeout(() => {
            copyRespBtn.classList.remove('copied');
            const sp = copyRespBtn.querySelector('span');
            if (sp) sp.textContent = 'Copy';
          }, 1800);
        }
      }
    }
  });

  el.messageInput.addEventListener('input', autoResizeInput);
  el.messageInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isGenerating) {
        sendMessage(el.messageInput.value);
      }
    }
  });

  el.attachImageBtn.addEventListener('click', () => {
    el.imageUploadInput.click();
  });

  el.imageUploadInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const processed = await compressAndLoadImage(file);
      pendingImage = processed;
      el.imagePreviewThumb.src = processed.previewUrl;
      el.imagePreviewName.textContent = processed.name;
      el.imagePreviewBar.style.display = 'flex';
      el.messageInput.focus();
    } catch (err) {
      showToast(err.message || 'Unable to attach image.');
      clearPendingImage();
    }
  });

  el.removeImageBtn.addEventListener('click', clearPendingImage);

  el.createImageBtn.addEventListener('click', generateImageFromPrompt);

  el.chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (isGenerating && activeAbortController) {
      activeAbortController.abort();
      return;
    }
    sendMessage(el.messageInput.value);
  });

  syncStatusUI();
  renderHistory();
  renderMessages();
})();
