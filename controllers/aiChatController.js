const AiChatSession = require('../models/AiChatSession');
const User = require('../models/User');

const MAX_MESSAGES = 200;

function getGeminiKey() {
  for (const [k, v] of Object.entries(process.env)) {
    if (/gemini/i.test(k) && typeof v === 'string' && v.trim()) {
      return v.trim();
    }
  }
  return '';
}

function getTmdbKey() {
  for (const [k, v] of Object.entries(process.env)) {
    if (/tmdb/i.test(k) && typeof v === 'string' && v.trim()) {
      return v.trim();
    }
  }
  return '';
}

function sanitizeMessage(msg) {
  const role = msg && msg.role === 'assistant' ? 'assistant' : 'user';
  const content = msg && typeof msg.content === 'string' ? msg.content : '';
  const results = Array.isArray(msg?.results) ? msg.results : undefined;

  const cleanResults = results
    ? results
        .map((r) => ({
          id: Number(r.id),
          name: typeof r.name === 'string' ? r.name : '',
          original_name: typeof r.original_name === 'string' ? r.original_name : '',
          poster_path: typeof r.poster_path === 'string' ? r.poster_path : '',
          first_air_date: typeof r.first_air_date === 'string' ? r.first_air_date : '',
        }))
        .filter((r) => Number.isFinite(r.id))
    : undefined;

  return {
    role,
    content: content.trim(),
    results: cleanResults && cleanResults.length ? cleanResults : undefined,
    createdAt: new Date(),
  };
}

function extractJsonObject(text) {
  if (!text || typeof text !== 'string') return null;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

async function callGemini(prompt) {
  const key = getGeminiKey();
  if (!key) return null;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(key)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.7, maxOutputTokens: 700 },
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const err = new Error(`Gemini error ${res.status}: ${errText.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }

  const data = await res.json();
  return data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
}

async function searchTmdbForTitle(title) {
  const key = getTmdbKey();
  if (!key || !title) return null;
  try {
    const url = `https://api.themoviedb.org/3/search/tv?api_key=${encodeURIComponent(key)}&query=${encodeURIComponent(title)}&language=en-US&page=1`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const data = await res.json();
    const first = Array.isArray(data.results) ? data.results[0] : null;
    if (!first) return null;
    return {
      id: Number(first.id),
      name: first.name || '',
      original_name: first.original_name || '',
      poster_path: first.poster_path || '',
      first_air_date: first.first_air_date || '',
    };
  } catch {
    return null;
  }
}

async function searchTmdbFallback(query) {
  const key = getTmdbKey();
  if (!key) return [];
  try {
    const url = query
      ? `https://api.themoviedb.org/3/search/tv?api_key=${encodeURIComponent(key)}&query=${encodeURIComponent(query)}&language=en-US&page=1`
      : `https://api.themoviedb.org/3/discover/tv?api_key=${encodeURIComponent(key)}&with_genres=18,10749&with_original_language=th|ko|ja|zh|tl&sort_by=popularity.desc`;
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return [];
    const data = await res.json();
    return (Array.isArray(data.results) ? data.results : [])
      .slice(0, 6)
      .map((r) => ({
        id: Number(r.id),
        name: r.name || '',
        original_name: r.original_name || '',
        poster_path: r.poster_path || '',
        first_air_date: r.first_air_date || '',
      }));
  } catch {
    return [];
  }
}

// GET /api/ai-chat
exports.getSession = async (req, res) => {
  try {
    const session = await AiChatSession.findOne({ user: req.user.id }).lean();
    res.json({ messages: session?.messages || [] });
  } catch (e) {
    console.error('getSession error', e);
    res.status(500).json({ message: 'Server error' });
  }
};

// POST /api/ai-chat/messages { role, content, results? }
exports.appendMessage = async (req, res) => {
  try {
    const msg = sanitizeMessage(req.body || {});
    if (!msg.content) return res.status(400).json({ message: 'content is required' });

    const session = await AiChatSession.findOneAndUpdate(
      { user: req.user.id },
      {
        $setOnInsert: { user: req.user.id },
        $push: { messages: { $each: [msg], $slice: -MAX_MESSAGES } },
      },
      { new: true, upsert: true }
    ).lean();

    res.status(201).json({ messages: session?.messages || [] });
  } catch (e) {
    console.error('appendMessage error', e);
    res.status(500).json({ message: 'Server error' });
  }
};

// POST /api/ai-chat/ask { message }
// Calls Gemini securely on the backend with user preferences + session history,
// resolves recommended BL titles on TMDB, and persists both messages.
exports.askAi = async (req, res) => {
  try {
    const userText = String(req.body?.message || '').trim().slice(0, 1000);
    if (!userText) return res.status(400).json({ message: 'message is required' });

    const [userDoc, sessionDoc] = await Promise.all([
      User.findById(req.user.id).select('preferences profile.favoriteDramas profile.favoriteShips').lean(),
      AiChatSession.findOne({ user: req.user.id }).lean(),
    ]);

    const recentHistory = (sessionDoc?.messages || [])
      .slice(-8)
      .map((m) => `${m.role === 'assistant' ? 'Assistant' : 'User'}: ${m.content}`)
      .join('\n');

    const prefsParts = [];
    if (userDoc?.preferences?.favoriteCountries?.length) {
      prefsParts.push(`Favorite BL regions: ${userDoc.preferences.favoriteCountries.join(', ')}`);
    }
    if (userDoc?.preferences?.favoriteGenres?.length) {
      prefsParts.push(`Favorite tropes/genres: ${userDoc.preferences.favoriteGenres.join(', ')}`);
    }
    if (userDoc?.profile?.favoriteDramas?.length) {
      prefsParts.push(`Favorite dramas: ${userDoc.profile.favoriteDramas.join(', ')}`);
    }
    const userPrefsBlock = prefsParts.length ? `User profile context:\n${prefsParts.join('\n')}\n\n` : '';

    let replyText = '';
    let results = [];
    let aiStatus = 'ok';

    const geminiKey = getGeminiKey();
    if (geminiKey) {
      try {
        const prompt = `You are BLVerse AI, a knowledgeable, warm Boys' Love (BL) and LGBTQ+ drama/danmei assistant.

${userPrefsBlock}${recentHistory ? `Recent conversation:\n${recentHistory}\n\n` : ''}User message: ${userText}

Respond ONLY as valid JSON (no markdown fences) with this schema:
{
  "reply": "A concise, helpful 1-2 paragraph reply (60-140 words, plain text, friendly, no filler openers like 'Sure!').",
  "titles": ["Exact TV series title 1", "Exact TV series title 2"]
}

Rules:
- Populate "titles" with 4-6 real, well-known BL / queer TV series titles ONLY if the user is asking for recommendations, similar shows, or what to watch. Otherwise leave "titles" as [].
- Tailor suggestions to the user's region/trope preferences when relevant.`;

        const raw = await callGemini(prompt);
        const parsed = extractJsonObject(raw);
        if (parsed && typeof parsed.reply === 'string' && parsed.reply.trim()) {
          replyText = parsed.reply.trim();
          const titles = Array.isArray(parsed.titles)
            ? parsed.titles.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 6)
            : [];

          if (titles.length > 0) {
            const settled = await Promise.allSettled(titles.map((t) => searchTmdbForTitle(t)));
            const seen = new Set();
            for (const r of settled) {
              if (r.status === 'fulfilled' && r.value && !seen.has(r.value.id)) {
                seen.add(r.value.id);
                results.push(r.value);
              }
            }
          }
        } else if (raw && raw.trim()) {
          replyText = raw.trim();
        }
      } catch (err) {
        console.warn('Gemini backend call failed:', err.message);
        aiStatus = err.status === 429 ? 'rate_limited' : 'fallback';
      }
    } else {
      aiStatus = 'unconfigured';
    }

    // Honest fallback if Gemini key missing or failed
    if (!replyText) {
      const fallbackShows = await searchTmdbFallback(userText);
      results = fallbackShows;
      if (aiStatus === 'rate_limited') {
        replyText = 'AI is temporarily rate-limited. Here are matching drama results from our catalog instead — try asking again in a minute!';
      } else if (aiStatus === 'unconfigured') {
        replyText = results.length
          ? 'AI chat is running in catalog-search mode right now (Gemini key not configured on server). Here are matching dramas:'
          : 'AI chat is currently in catalog-search mode. Try searching a specific BL title or visit BLDB to browse!';
      } else {
        replyText = results.length
          ? 'I had trouble reaching the AI model, so here are matching dramas from our catalog:'
          : 'I had trouble reaching the AI model right now. Please try again in a moment!';
      }
    }

    const userMsg = sanitizeMessage({ role: 'user', content: userText });
    const assistantMsg = sanitizeMessage({ role: 'assistant', content: replyText, results });

    const updated = await AiChatSession.findOneAndUpdate(
      { user: req.user.id },
      {
        $setOnInsert: { user: req.user.id },
        $push: { messages: { $each: [userMsg, assistantMsg], $slice: -MAX_MESSAGES } },
      },
      { new: true, upsert: true }
    ).lean();

    res.status(201).json({
      messages: updated?.messages || [],
      assistantMessage: assistantMsg,
    });
  } catch (e) {
    console.error('askAi error', e);
    res.status(500).json({ message: 'Server error' });
  }
};

// DELETE /api/ai-chat
exports.clearSession = async (req, res) => {
  try {
    await AiChatSession.deleteOne({ user: req.user.id });
    res.json({ ok: true });
  } catch (e) {
    console.error('clearSession error', e);
    res.status(500).json({ message: 'Server error' });
  }
};
