/* =========================================================
   SÖZ DEFTERİM - PART 4: AI ONARIM, DÜZENLEME VE ESNEK ARAMA
   ========================================================= */

const STORAGE_KEY = "soz_defterim_quotes_v1";
const THEME_KEY = "soz_defterim_theme_v1";
const API_KEY_STORAGE = "soz_defterim_gemini_key_v1";
const AI_MODEL_STORAGE = "soz_defterim_gemini_model_v1";
const DEFAULT_AI_MODEL = "gemini-2.5-flash";

// Türkçe kısaltmalar (cümle sonu sanılıp bölünmemesi için)
const TR_ABBR_REGEX =
  /(^|[\s(])(vb|vs|dr|prof|doç|bkz|örn|yy|hz|av|müh|st|cad|sok|mah|no)\./gi;

// Uygulama Durumu (State)
const state = {
  quotes: [],
  activePool: "all",
  searchQuery: "",
  currentQuoteId: null,
  decks: {},
  history: [],
  historyIndex: -1,
};

// HTML Elemanları
const el = {
  totalCount: document.getElementById("total-count"),
  searchToggleBtn: document.getElementById("search-toggle-btn"),
  searchBar: document.getElementById("search-bar"),
  searchInput: document.getElementById("search-input"),
  clearSearchBtn: document.getElementById("clear-search-btn"),
  themeToggleBtn: document.getElementById("theme-toggle-btn"),
  settingsBtn: document.getElementById("settings-btn"),
  openImportBtn: document.getElementById("open-import-btn"),
  poolTabs: document.getElementById("pool-tabs"),
  quoteCard: document.getElementById("quote-card"),
  quoteCategory: document.getElementById("quote-category"),
  quoteIndex: document.getElementById("quote-index"),
  editBtn: document.getElementById("edit-btn"),
  deleteBtn: document.getElementById("delete-btn"),
  quoteText: document.getElementById("quote-text"),
  favBtn: document.getElementById("fav-btn"),
  copyBtn: document.getElementById("copy-btn"),
  aiFixBtn: document.getElementById("ai-fix-btn"),
  prevBtn: document.getElementById("prev-btn"),
  randomBtn: document.getElementById("random-btn"),
  nextBtn: document.getElementById("next-btn"),

  // Import Modal
  importModal: document.getElementById("import-modal"),
  closeImportBtn: document.getElementById("close-import-btn"),
  txtFileInput: document.getElementById("txt-file-input"),
  bulkInput: document.getElementById("bulk-input"),
  autoCleanCheck: document.getElementById("auto-clean-check"),
  exportTxtBtn: document.getElementById("export-txt-btn"),
  saveNotesBtn: document.getElementById("save-notes-btn"),

  // Edit Modal
  editModal: document.getElementById("edit-modal"),
  closeEditBtn: document.getElementById("close-edit-btn"),
  editQuoteInput: document.getElementById("edit-quote-input"),
  cancelEditBtn: document.getElementById("cancel-edit-btn"),
  saveEditBtn: document.getElementById("save-edit-btn"),

  // Settings Modal
  settingsModal: document.getElementById("settings-modal"),
  closeSettingsBtn: document.getElementById("close-settings-btn"),
  apiKeyInput: document.getElementById("api-key-input"),
  aiModelInput: document.getElementById("ai-model-input"),
  clearApiKeyBtn: document.getElementById("clear-api-key-btn"),
  saveSettingsBtn: document.getElementById("save-settings-btn"),
  clearAllQuotesBtn: document.getElementById("clear-all-quotes-btn"),
};

/* =========================================================
   1. METİN TEMİZLEME, ESNEK ARAMA VE CÜMLE SAYMA MOTORU
   ========================================================= */

/**
 * Türkçe karakter esnek arama normalleştirici:
 * "Işık ve Sabır" -> "isik ve sabir"
 */
function normalizeForSearch(str) {
  return str
    .replace(/İ/g, "i")
    .replace(/I/g, "i")
    .toLowerCase()
    .replace(/ç/g, "c")
    .replace(/ğ/g, "g")
    .replace(/ı/g, "i")
    .replace(/ö/g, "o")
    .replace(/ş/g, "s")
    .replace(/ü/g, "u")
    .replace(/â/g, "a")
    .replace(/î/g, "i")
    .replace(/û/g, "u");
}

function cleanTurkishText(rawText) {
  let text = rawText.trim();
  if (!text) return "";

  text = text.replace(/^(\s*[-*•–—]+|\s*\d+[.)])\s+/, "");

  const savedAbbrs = [];
  text = text.replace(TR_ABBR_REGEX, (match) => {
    const token = `__ABBR_${savedAbbrs.length}__`;
    savedAbbrs.push(match);
    return token;
  });

  text = text.replace(/\s+/g, " ");
  text = text.replace(/\.{2,}/g, "...");
  text = text.replace(/\s+([,.;:!?])/g, "$1");
  text = text.replace(/([,.;:!?])([A-Za-zÇĞİÖŞÜçğıöşü])/g, "$1 $2");
  text = text.replace(/^([a-zçğıöşü])/, (_, ch) =>
    ch.toLocaleUpperCase("tr-TR")
  );
  text = text.replace(
    /([.!?]\s+)([a-zçğıöşü])/g,
    (_, sep, ch) => sep + ch.toLocaleUpperCase("tr-TR")
  );

  savedAbbrs.forEach((abbr, i) => {
    text = text.replace(`__ABBR_${i}__`, abbr);
  });

  if (!/[.!?…"”']$/.test(text)) {
    text += ".";
  }

  return text.trim();
}

function countSentences(text) {
  const masked = text
    .replace(TR_ABBR_REGEX, "$1$2")
    .replace(/\b\d+\./g, "")
    .replace(/\.{3}/g, ".");

  const segments = masked
    .split(/[.!?]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 2);

  return Math.max(1, segments.length);
}

function detectPool(sentenceCount) {
  if (sentenceCount <= 1) return "short";
  if (sentenceCount <= 3) return "medium";
  return "long";
}

function getPoolLabel(pool) {
  const labels = {
    short: "1 Cümle",
    medium: "2-3 Cümle",
    long: "Uzun Alıntı",
  };
  return labels[pool] || "Söz";
}

function parseBulkNotes(rawInput, shouldClean) {
  const lines = rawInput.split(/\r?\n+/);
  const existingNormalized = new Set(
    state.quotes.map((q) => q.text.toLocaleLowerCase("tr-TR"))
  );

  const added = [];
  let skippedDuplicates = 0;

  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (!line || line.length < 4) continue;
    if (/^[-_=*~.]+$/.test(line)) continue;
    if (/^(sayfa\s*)?\d+$/i.test(line)) continue;

    line = shouldClean
      ? cleanTurkishText(line)
      : line.replace(/^(\s*[-*•–—]+|\s*\d+[.)])\s+/, "").trim();

    const normalized = line.toLocaleLowerCase("tr-TR");
    if (existingNormalized.has(normalized)) {
      skippedDuplicates++;
      continue;
    }

    existingNormalized.add(normalized);
    const sentences = countSentences(line);

    added.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      text: line,
      sentences,
      pool: detectPool(sentences),
      favorite: false,
      createdAt: Date.now(),
    });
  }

  return { added, skippedDuplicates };
}

/* =========================================================
   2. GEMINI API İLE YAPAY ZEKA CÜMLE ONARIM MODÜLÜ
   ========================================================= */

async function repairWithGeminiAI(originalText) {
  const apiKey = (localStorage.getItem(API_KEY_STORAGE) || "").trim();
  const model = (localStorage.getItem(AI_MODEL_STORAGE) || DEFAULT_AI_MODEL).trim();

  if (!apiKey) {
    return { usedAI: false, text: cleanTurkishText(originalText) };
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const prompt = [
    "Aşağıdaki Türkçe özlü söz, atasözü veya alıntıyı sadece harf hataları, yazım yanlışları, noktalama eksikleri ve bariz devriklik/anlatım bozuklukları açısından düzelt.",
    "Sözün orijinal anlamını, üslubunu ve ruhunu kesinlikle değiştirme.",
    "Ek açıklama, başlık veya fazladan tırnak işareti koyma; yalnızca düzeltilmiş son metni döndür.",
    "",
    `Metin: ${originalText}`,
  ].join("\n");

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
      },
    }),
  });

  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    const msg = errData?.error?.message || `HTTP ${response.status}`;
    throw new Error(msg);
  }

  const data = await response.json();
  let fixed = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();

  if (!fixed) {
    throw new Error("Yapay zeka boş yanıt döndürdü");
  }

  // Orijinal metinde tırnak yoksa modelin eklediği dış tırnakları temizle
  if (!/^["“]/.test(originalText.trim())) {
    fixed = fixed.replace(/^["“]|["”]$/g, "").trim();
  }

  return { usedAI: true, text: fixed };
}

/* =========================================================
   3. TEKRARSIZ RASTGELE KART DESTESİ VE FİLTRELEME
   ========================================================= */

function getFilteredQuotes() {
  const q = normalizeForSearch(state.searchQuery.trim());

  return state.quotes.filter((item) => {
    const matchesPool =
      state.activePool === "all" ||
      (state.activePool === "favorites" && item.favorite) ||
      item.pool === state.activePool;

    if (!matchesPool) return false;
    if (!q) return true;

    return normalizeForSearch(item.text).includes(q);
  });
}

function getFilterKey() {
  return `${state.activePool}::${normalizeForSearch(state.searchQuery.trim())}`;
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function drawNextRandomQuote() {
  const filtered = getFilteredQuotes();
  if (filtered.length === 0) return null;

  const key = getFilterKey();
  const validIds = new Set(filtered.map((q) => q.id));

  let deck = (state.decks[key] || []).filter((id) => validIds.has(id));

  if (deck.length === 0) {
    deck = shuffleArray(filtered.map((q) => q.id));
    if (deck.length > 1 && deck[deck.length - 1] === state.currentQuoteId) {
      [deck[0], deck[deck.length - 1]] = [deck[deck.length - 1], deck[0]];
    }
  }

  const nextId = deck.pop();
  state.decks[key] = deck;
  return filtered.find((q) => q.id === nextId) || null;
}

/* =========================================================
   4. EKRANA ÇİZİM VE GEZİNTİ
   ========================================================= */

function updateTotalCount() {
  el.totalCount.textContent = `${state.quotes.length} söz`;
}

function renderCard(quote, animate = true) {
  const filtered = getFilteredQuotes();

  const applyContent = () => {
    if (!quote) {
      state.currentQuoteId = null;
      el.quoteCategory.textContent =
        state.activePool === "favorites" ? "Favoriler" : "Boş Havuz";
      el.quoteIndex.textContent = "0 / 0";
      el.quoteText.textContent =
        state.quotes.length === 0
          ? 'Henüz not eklenmedi. Sağ üstteki "+ Ekle" butonundan Samsung Notes metnini yapıştırarak başlayabilirsin.'
          : "Bu havuzda veya aramada eşleşen söz bulunamadı.";
      el.favBtn.classList.remove("favorited");
      el.favBtn.textContent = "☆ Favori";
      el.editBtn.classList.add("hidden");
      el.deleteBtn.classList.add("hidden");
      return;
    }

    state.currentQuoteId = quote.id;
    const position = filtered.findIndex((item) => item.id === quote.id) + 1;

    el.quoteCategory.textContent = `${getPoolLabel(quote.pool)} • ${quote.sentences} cümle`;
    el.quoteIndex.textContent = `${position} / ${filtered.length}`;
    el.quoteText.textContent = quote.text;
    el.editBtn.classList.remove("hidden");
    el.deleteBtn.classList.remove("hidden");

    if (quote.favorite) {
      el.favBtn.classList.add("favorited");
      el.favBtn.textContent = "★ Favori";
    } else {
      el.favBtn.classList.remove("favorited");
      el.favBtn.textContent = "☆ Favori";
    }
  };

  if (!animate) {
    applyContent();
    return;
  }

  el.quoteCard.classList.add("is-switching");
  setTimeout(() => {
    applyContent();
    el.quoteCard.classList.remove("is-switching");
  }, 130);
}

function showRandomQuote(animate = true) {
  const nextQuote = drawNextRandomQuote();
  if (!nextQuote) {
    renderCard(null, animate);
    return;
  }

  if (state.historyIndex < state.history.length - 1) {
    state.history = state.history.slice(0, state.historyIndex + 1);
  }

  state.history.push(nextQuote.id);
  state.historyIndex = state.history.length - 1;
  renderCard(nextQuote, animate);
}

function showPrevQuote() {
  if (state.historyIndex <= 0) {
    showToast("Daha önceki söz yok");
    return;
  }

  state.historyIndex--;
  const prevId = state.history[state.historyIndex];
  const found = state.quotes.find((q) => q.id === prevId);
  if (found) {
    renderCard(found, true);
  } else {
    showPrevQuote();
  }
}

function showNextQuote() {
  if (state.historyIndex < state.history.length - 1) {
    state.historyIndex++;
    const nextId = state.history[state.historyIndex];
    const found = state.quotes.find((q) => q.id === nextId);
    if (found) {
      renderCard(found, true);
      return;
    }
  }
  showRandomQuote(true);
}

/* =========================================================
   5. KAYIT, YEDEKLEME, TEMA VE BİLDİRİMLER
   ========================================================= */

function saveToStorage() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.quotes));
  updateTotalCount();
}

function loadFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    state.quotes = raw ? JSON.parse(raw) : [];
  } catch {
    state.quotes = [];
  }
  updateTotalCount();
}

function applyTheme(theme) {
  const isLight = theme === "light";
  document.body.classList.toggle("light-theme", isLight);
  el.themeToggleBtn.textContent = isLight ? "☀️" : "🌙";
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute("content", isLight ? "#f8fafc" : "#0f172a");
  localStorage.setItem(THEME_KEY, theme);
}

let toastTimer = null;
function showToast(message) {
  let toast = document.querySelector(".toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.className = "toast";
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.classList.remove("hidden");

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.add("hidden");
  }, 2600);
}

function exportQuotesAsTxt() {
  if (state.quotes.length === 0) {
    showToast("Yedeklenecek söz yok");
    return;
  }

  const content = state.quotes.map((q) => q.text).join("\n\n");
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = url;
  link.download = "soz-defterim-yedek.txt";
  link.click();

  URL.revokeObjectURL(url);
  showToast(`${state.quotes.length} söz .txt olarak indirildi`);
}

function isAnyModalOpen() {
  return (
    !el.importModal.classList.contains("hidden") ||
    !el.editModal.classList.contains("hidden") ||
    !el.settingsModal.classList.contains("hidden")
  );
}

/* =========================================================
   6. TÜM ETKİLEŞİMLER VE OLAY DİNLEYİCİLERİ
   ========================================================= */

function bindEvents() {
  // Gezinti
  el.randomBtn.addEventListener("click", () => showRandomQuote(true));
  el.prevBtn.addEventListener("click", showPrevQuote);
  el.nextBtn.addEventListener("click", showNextQuote);

  // Havuz Sekmeleri
  el.poolTabs.addEventListener("click", (e) => {
    const btn = e.target.closest(".tab-btn");
    if (!btn) return;

    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");

    state.activePool = btn.dataset.pool;
    state.history = [];
    state.historyIndex = -1;
    showRandomQuote(true);
  });

  // Favori
  el.favBtn.addEventListener("click", () => {
    const current = state.quotes.find((q) => q.id === state.currentQuoteId);
    if (!current) return;

    current.favorite = !current.favorite;
    saveToStorage();
    renderCard(current, false);
    showToast(current.favorite ? "Favorilere eklendi" : "Favorilerden çıkarıldı");
  });

  // Kopyala
  el.copyBtn.addEventListener("click", async () => {
    const current = state.quotes.find((q) => q.id === state.currentQuoteId);
    if (!current) return;

    try {
      await navigator.clipboard.writeText(current.text);
      showToast("Söz kopyalandı");
    } catch {
      showToast("Kopyalama başarısız");
    }
  });

  // Yapay Zeka ile Düzelt (API anahtarı yoksa çevrimdışı motor çalışır)
  el.aiFixBtn.addEventListener("click", async () => {
    const current = state.quotes.find((q) => q.id === state.currentQuoteId);
    if (!current) return;

    const originalBtnText = el.aiFixBtn.textContent;
    el.aiFixBtn.disabled = true;
    el.aiFixBtn.textContent = "⏳ Onarılıyor...";

    try {
      const result = await repairWithGeminiAI(current.text);
      current.text = result.text;
      current.sentences = countSentences(result.text);
      current.pool = detectPool(current.sentences);
      saveToStorage();
      renderCard(current, false);

      if (result.usedAI) {
        showToast("✨ Yapay zeka ile onarıldı");
      } else {
        showToast("Çevrimdışı toparlandı (AI için ⚙️'dan anahtar ekle)");
      }
    } catch (err) {
      console.error("AI Onarım Hatası:", err);
      showToast(`AI hatası: ${err.message.slice(0, 55)}`);
    } finally {
      el.aiFixBtn.disabled = false;
      el.aiFixBtn.textContent = originalBtnText;
    }
  });

  // Kart Düzenleme Penceresi
  el.editBtn.addEventListener("click", () => {
    const current = state.quotes.find((q) => q.id === state.currentQuoteId);
    if (!current) return;

    el.editQuoteInput.value = current.text;
    el.editModal.classList.remove("hidden");
    el.editQuoteInput.focus();
  });

  const closeEditModal = () => el.editModal.classList.add("hidden");
  el.closeEditBtn.addEventListener("click", closeEditModal);
  el.cancelEditBtn.addEventListener("click", closeEditModal);
  el.editModal.addEventListener("click", (e) => {
    if (e.target === el.editModal) closeEditModal();
  });

  el.saveEditBtn.addEventListener("click", () => {
    const current = state.quotes.find((q) => q.id === state.currentQuoteId);
    if (!current) return;

    const updatedText = el.editQuoteInput.value.trim();
    if (!updatedText) {
      showToast("Söz metni boş olamaz");
      return;
    }

    current.text = updatedText;
    current.sentences = countSentences(updatedText);
    current.pool = detectPool(current.sentences);
    state.decks = {};
    saveToStorage();
    closeEditModal();
    renderCard(current, false);
    showToast("Söz güncellendi");
  });

  // Kart Silme
  el.deleteBtn.addEventListener("click", () => {
    const current = state.quotes.find((q) => q.id === state.currentQuoteId);
    if (!current) return;

    const confirmed = confirm("Bu sözü kalıcı olarak silmek istiyor musun?");
    if (!confirmed) return;

    state.quotes = state.quotes.filter((q) => q.id !== current.id);
    state.history = state.history.filter((id) => id !== current.id);
    state.historyIndex = state.history.length - 1;
    state.decks = {};
    saveToStorage();
    showRandomQuote(true);
    showToast("Söz silindi");
  });

  // Ayarlar ve Gemini API Penceresi
  el.settingsBtn.addEventListener("click", () => {
    el.apiKeyInput.value = localStorage.getItem(API_KEY_STORAGE) || "";
    el.aiModelInput.value =
      localStorage.getItem(AI_MODEL_STORAGE) || DEFAULT_AI_MODEL;
    el.settingsModal.classList.remove("hidden");
  });

  const closeSettingsModal = () => el.settingsModal.classList.add("hidden");
  el.closeSettingsBtn.addEventListener("click", closeSettingsModal);
  el.settingsModal.addEventListener("click", (e) => {
    if (e.target === el.settingsModal) closeSettingsModal();
  });

  el.saveSettingsBtn.addEventListener("click", () => {
    const key = el.apiKeyInput.value.trim();
    const model = el.aiModelInput.value.trim() || DEFAULT_AI_MODEL;

    if (key) {
      localStorage.setItem(API_KEY_STORAGE, key);
    } else {
      localStorage.removeItem(API_KEY_STORAGE);
    }
    localStorage.setItem(AI_MODEL_STORAGE, model);
    closeSettingsModal();
    showToast(key ? "Gemini AI anahtarı kaydedildi" : "Ayarlar güncellendi");
  });

  el.clearApiKeyBtn.addEventListener("click", () => {
    localStorage.removeItem(API_KEY_STORAGE);
    el.apiKeyInput.value = "";
    showToast("API anahtarı cihazdan silindi");
  });

  el.clearAllQuotesBtn.addEventListener("click", () => {
    if (state.quotes.length === 0) {
      showToast("Zaten kayıtlı söz yok");
      return;
    }

    const ok = confirm(
      `Kayıtlı ${state.quotes.length} sözün tamamı silinecek. Önce .txt yedeği aldığından emin misin?`
    );
    if (!ok) return;

    state.quotes = [];
    state.decks = {};
    state.history = [];
    state.historyIndex = -1;
    saveToStorage();
    closeSettingsModal();
    renderCard(null, false);
    showToast("Tüm sözler temizlendi");
  });

  // Tema
  el.themeToggleBtn.addEventListener("click", () => {
    const isLight = document.body.classList.contains("light-theme");
    applyTheme(isLight ? "dark" : "light");
  });

  // Arama
  el.searchToggleBtn.addEventListener("click", () => {
    el.searchBar.classList.toggle("hidden");
    if (!el.searchBar.classList.contains("hidden")) {
      el.searchInput.focus();
    }
  });

  el.searchInput.addEventListener("input", () => {
    state.searchQuery = el.searchInput.value;
    state.history = [];
    state.historyIndex = -1;
    showRandomQuote(false);
  });

  el.clearSearchBtn.addEventListener("click", () => {
    el.searchInput.value = "";
    state.searchQuery = "";
    el.searchBar.classList.add("hidden");
    state.history = [];
    state.historyIndex = -1;
    showRandomQuote(false);
  });

  // Not Ekleme Penceresi
  el.openImportBtn.addEventListener("click", () => {
    el.importModal.classList.remove("hidden");
    el.bulkInput.focus();
  });

  el.closeImportBtn.addEventListener("click", () => {
    el.importModal.classList.add("hidden");
  });

  el.importModal.addEventListener("click", (e) => {
    if (e.target === el.importModal) el.importModal.classList.add("hidden");
  });

  el.txtFileInput.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (ev) => {
      el.bulkInput.value = ev.target.result || "";
      showToast(`${file.name} yüklendi, "Ayrıştır ve Kaydet"e bas`);
    };
    reader.readAsText(file, "UTF-8");
    e.target.value = "";
  });

  el.saveNotesBtn.addEventListener("click", () => {
    const raw = el.bulkInput.value.trim();
    if (!raw) {
      showToast("Önce not yapıştır veya .txt seç");
      return;
    }

    const { added, skippedDuplicates } = parseBulkNotes(
      raw,
      el.autoCleanCheck.checked
    );

    if (added.length === 0) {
      showToast("Yeni söz bulunamadı (tümü zaten kayıtlı)");
      return;
    }

    state.quotes.push(...added);
    state.decks = {};
    saveToStorage();

    el.bulkInput.value = "";
    el.importModal.classList.add("hidden");
    showRandomQuote(true);

    const msg =
      skippedDuplicates > 0
        ? `${added.length} söz eklendi (${skippedDuplicates} tekrar atlandı)`
        : `${added.length} yeni söz eklendi`;
    showToast(msg);
  });

  el.exportTxtBtn.addEventListener("click", exportQuotesAsTxt);

  // Mobil Sağa / Sola Kaydırma (Swipe)
  let touchStartX = 0;
  el.quoteCard.addEventListener(
    "touchstart",
    (e) => {
      touchStartX = e.changedTouches[0].screenX;
    },
    { passive: true }
  );

  el.quoteCard.addEventListener(
    "touchend",
    (e) => {
      const diff = e.changedTouches[0].screenX - touchStartX;
      if (diff < -50) showNextQuote();
      if (diff > 50) showPrevQuote();
    },
    { passive: true }
  );

  // Klavye Kısayolları
  document.addEventListener("keydown", (e) => {
    if (isAnyModalOpen()) return;
    if (["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName)) return;

    if (e.code === "Space") {
      e.preventDefault();
      showRandomQuote(true);
    } else if (e.code === "ArrowRight") {
      showNextQuote();
    } else if (e.code === "ArrowLeft") {
      showPrevQuote();
    }
  });
}

/* =========================================================
   7. BAŞLATMA (INIT)
   ========================================================= */
function init() {
  const savedTheme = localStorage.getItem(THEME_KEY) || "dark";
  applyTheme(savedTheme);
  loadFromStorage();
  bindEvents();

  if (state.quotes.length > 0) {
    showRandomQuote(false);
  } else {
    renderCard(null, false);
  }
}

init();
// Çevrimdışı çalışma (PWA Service Worker) kaydı
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("./sw.js")
      .catch((err) => console.warn("Service Worker kaydı başarısız:", err));
  });
}