/**
 * Editor's Picks controller — serves curated BL drama lists enriched
 * with TMDB posters, IDs, ratings, and release years cached in memory.
 */

const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
let PICKS_CACHE = { at: 0, lists: null };

function getTmdbKey() {
  for (const [k, v] of Object.entries(process.env)) {
    if (/tmdb/i.test(k) && typeof v === 'string' && v.trim()) {
      return v.trim();
    }
  }
  return '';
}

const CURATED_LISTS = [
  {
    id: 'beginners-2025',
    title: 'BL for Beginners',
    description: "Perfect starter dramas if you're new to BL — wholesome, engaging, and easy to love.",
    tags: ['vibe:beginner'],
    items: [
      { title: 'Semantic Error', search: 'Semantic Error' },
      { title: 'Cherry Magic! (Japan)', search: 'Cherry Magic! Thirty Years of Virginity' },
      { title: 'Light On Me', search: 'Light On Me' },
      { title: 'Our Dating Sim', search: 'Our Dating Sim' },
      { title: 'Bad Buddy', search: 'Bad Buddy' },
      { title: 'My Tooth Your Love', search: 'My Tooth Your Love' },
    ],
  },
  {
    id: 'top-2025',
    title: 'Top 10 Must-Watch BLs',
    description: 'Handpicked standouts — buzzed-about, well-crafted, and memorable.',
    tags: ['vibe:top10'],
    items: [
      { title: 'The Eighth Sense', search: 'The Eighth Sense' },
      { title: 'To My Star', search: 'To My Star' },
      { title: 'Cherry Magic! (Thailand)', search: 'Cherry Magic Thailand' },
      { title: 'Old Fashion Cupcake', search: 'Old Fashion Cupcake' },
      { title: 'My School President', search: 'My School President' },
      { title: 'HIStory3: Trapped', search: 'HIStory3: Trapped' },
      { title: 'La Pluie', search: 'La Pluie' },
      { title: 'Moonlight Chicken', search: 'Moonlight Chicken' },
      { title: 'SOTUS: The Series', search: 'SOTUS' },
      { title: 'KinnPorsche', search: 'KinnPorsche' },
    ],
  },
  {
    id: 'cozy-slice-of-life',
    title: 'Cozy Slice-of-Life BL',
    description: 'Soft, warm, low-stakes series for relaxed watching.',
    tags: ['vibe:sliceoflife'],
    items: [
      { title: "Ossan's Love", search: "Ossan's Love" },
      { title: 'The Tasty Florida', search: 'The Tasty Florida' },
      { title: 'Our Dining Table', search: 'Our Dining Table' },
      { title: 'Cherry Magic! (Japan)', search: 'Cherry Magic! Thirty Years of Virginity' },
      { title: 'Jun & Jun', search: 'Jun & Jun' },
      { title: 'A Shoulder to Cry On', search: 'A Shoulder to Cry On' },
    ],
  },
  {
    id: 'enemies-to-lovers',
    title: 'Enemies to Lovers',
    description: 'High tension, banter, and slow-burn payoff.',
    tags: ['trope:enemies'],
    items: [
      { title: 'KinnPorsche', search: 'KinnPorsche' },
      { title: 'HIStory3: Trapped', search: 'HIStory3: Trapped' },
      { title: 'Not Me', search: 'Not Me' },
      { title: 'Manner of Death', search: 'Manner of Death' },
      { title: 'Until We Meet Again', search: 'Until We Meet Again' },
      { title: 'Bad Buddy', search: 'Bad Buddy' },
    ],
  },
  {
    id: 'historical-period',
    title: 'Historical & Period',
    description: 'Period dramas, sweeping scores, and classic bonds.',
    tags: ['genre:historical'],
    items: [
      { title: 'Word of Honor', search: 'Word of Honor' },
      { title: 'The Untamed', search: 'The Untamed' },
      { title: "Nobleman Ryu's Wedding", search: "Nobleman Ryu's Wedding" },
      { title: 'A Tale of Thousand Stars', search: 'A Tale of Thousand Stars' },
      { title: 'To Sir, With Love', search: 'To Sir, With Love' },
      { title: 'I Feel You Linger in the Air', search: 'I Feel You Linger in the Air' },
    ],
  },
  {
    id: 'school-youth',
    title: 'School & Youth',
    description: 'First loves, campus clubs, and awkward confessions.',
    tags: ['genre:school', 'vibe:youth'],
    items: [
      { title: 'My School President', search: 'My School President' },
      { title: 'Light On Me', search: 'Light On Me' },
      { title: 'Semantic Error', search: 'Semantic Error' },
      { title: 'A Shoulder to Cry On', search: 'A Shoulder to Cry On' },
      { title: 'Blueming', search: 'Blueming' },
      { title: 'Takara-kun to Amagi-kun', search: 'Takara-kun' },
    ],
  },
  {
    id: 'workplace-office',
    title: 'Workplace & Office Romance',
    description: 'Coworkers turning quiet routines into romance.',
    tags: ['genre:workplace'],
    items: [
      { title: 'Cherry Magic! (Japan)', search: 'Cherry Magic! Thirty Years of Virginity' },
      { title: 'Old Fashion Cupcake', search: 'Old Fashion Cupcake' },
      { title: "Ossan's Love", search: "Ossan's Love" },
      { title: 'Jun & Jun', search: 'Jun & Jun' },
      { title: 'Our Dating Sim', search: 'Our Dating Sim' },
      { title: 'To My Star', search: 'To My Star' },
    ],
  },
  {
    id: 'fantasy-supernatural',
    title: 'Fantasy & Supernatural',
    description: 'Ghosts, magic, and stories touched by fate.',
    tags: ['genre:fantasy'],
    items: [
      { title: 'Cherry Magic! (Japan)', search: 'Cherry Magic! Thirty Years of Virginity' },
      { title: "He's Coming to Me", search: "He's Coming to Me" },
      { title: "Dear Doctor, I'm Coming for Your Soul", search: 'Dear Doctor' },
      { title: 'Ghost Host, Ghost House', search: 'Ghost Host Ghost House' },
      { title: 'Love in the Air', search: 'Love in the Air' },
      { title: 'Kiseki: Dear to Me', search: 'Kiseki: Dear to Me' },
    ],
  },
  {
    id: 'mystery-thriller',
    title: 'Mystery & Thriller',
    description: 'Higher stakes, investigations, and sharp twists.',
    tags: ['genre:thriller'],
    items: [
      { title: 'Manner of Death', search: 'Manner of Death' },
      { title: 'Not Me', search: 'Not Me' },
      { title: 'HIStory3: Trapped', search: 'HIStory3: Trapped' },
      { title: 'KinnPorsche', search: 'KinnPorsche' },
      { title: 'Triage', search: 'Triage' },
      { title: 'Dead Friend Forever', search: 'Dead Friend Forever' },
    ],
  },
  {
    id: 'sports-music',
    title: 'Sports & Music',
    description: 'On stage or on the track — ambition meets heart.',
    tags: ['genre:sports', 'genre:music'],
    items: [
      { title: 'My School President', search: 'My School President' },
      { title: 'Mr. Heart', search: 'Mr. Heart' },
      { title: 'You Make Me Dance', search: 'You Make Me Dance' },
      { title: 'Sing My Crush', search: 'Sing My Crush' },
      { title: 'ThamePo', search: 'ThamePo' },
      { title: 'Stay By My Side', search: 'Stay By My Side' },
    ],
  },
  {
    id: 'thai-bl',
    title: 'Thai BL Highlights',
    description: 'Iconic Thai titles and modern fan favorites.',
    tags: ['region:thai'],
    items: [
      { title: 'Bad Buddy', search: 'Bad Buddy' },
      { title: 'My School President', search: 'My School President' },
      { title: 'KinnPorsche', search: 'KinnPorsche' },
      { title: 'Moonlight Chicken', search: 'Moonlight Chicken' },
      { title: 'A Tale of Thousand Stars', search: 'A Tale of Thousand Stars' },
      { title: "He's Coming to Me", search: "He's Coming to Me" },
    ],
  },
  {
    id: 'korean-bl',
    title: 'Korean BL Highlights',
    description: 'Focused, heartfelt K-BL series worth bingeing.',
    tags: ['region:korean'],
    items: [
      { title: 'Semantic Error', search: 'Semantic Error' },
      { title: 'The Eighth Sense', search: 'The Eighth Sense' },
      { title: 'Light On Me', search: 'Light On Me' },
      { title: 'Our Dating Sim', search: 'Our Dating Sim' },
      { title: 'To My Star', search: 'To My Star' },
      { title: 'Blueming', search: 'Blueming' },
    ],
  },
  {
    id: 'japanese-bl',
    title: 'Japanese BL Highlights',
    description: 'Subtle storytelling, delicate feelings, and gentle humor.',
    tags: ['region:japanese'],
    items: [
      { title: 'Cherry Magic! (Japan)', search: 'Cherry Magic! Thirty Years of Virginity' },
      { title: 'Old Fashion Cupcake', search: 'Old Fashion Cupcake' },
      { title: 'Our Dining Table', search: 'Our Dining Table' },
      { title: "Ossan's Love", search: "Ossan's Love" },
      { title: 'My Beautiful Man', search: 'My Beautiful Man' },
      { title: 'Mr. Unlucky Has No Choice but to Kiss!', search: 'Mr. Unlucky Has No Choice' },
    ],
  },
  {
    id: 'taiwanese-bl',
    title: 'Taiwanese BL Highlights',
    description: 'HIStory classics and tender romances from Taiwan.',
    tags: ['region:taiwanese'],
    items: [
      { title: 'HIStory3: Trapped', search: 'HIStory3: Trapped' },
      { title: 'HIStory3: Make Our Days Count', search: 'HIStory3: Make Our Days Count' },
      { title: 'My Tooth Your Love', search: 'My Tooth Your Love' },
      { title: 'Plus & Minus', search: 'Plus & Minus' },
      { title: 'We Best Love', search: 'We Best Love' },
      { title: 'Unknown', search: 'Unknown' },
    ],
  },
  {
    id: 'slow-burn',
    title: 'Slow Burn',
    description: 'Quiet glances, patient pacing, and earned payoff.',
    tags: ['vibe:slowburn'],
    items: [
      { title: 'The Eighth Sense', search: 'The Eighth Sense' },
      { title: 'Old Fashion Cupcake', search: 'Old Fashion Cupcake' },
      { title: 'A Tale of Thousand Stars', search: 'A Tale of Thousand Stars' },
      { title: 'Light On Me', search: 'Light On Me' },
      { title: 'Word of Honor', search: 'Word of Honor' },
      { title: 'Our Dining Table', search: 'Our Dining Table' },
    ],
  },
  {
    id: 'friends-to-lovers',
    title: 'Friends to Lovers',
    description: 'Best friends catching feelings with familiar warmth.',
    tags: ['trope:friends'],
    items: [
      { title: 'Bad Buddy', search: 'Bad Buddy' },
      { title: 'Our Dating Sim', search: 'Our Dating Sim' },
      { title: 'Light On Me', search: 'Light On Me' },
      { title: 'My School President', search: 'My School President' },
      { title: 'Jun & Jun', search: 'Jun & Jun' },
      { title: 'Cherry Magic! (Japan)', search: 'Cherry Magic! Thirty Years of Virginity' },
    ],
  },
  {
    id: 'found-family',
    title: 'Found Family',
    description: 'Supportive friend groups and warm ensembles.',
    tags: ['trope:foundfamily'],
    items: [
      { title: 'Cherry Magic! (Japan)', search: 'Cherry Magic! Thirty Years of Virginity' },
      { title: "Ossan's Love", search: "Ossan's Love" },
      { title: 'My School President', search: 'My School President' },
      { title: 'Moonlight Chicken', search: 'Moonlight Chicken' },
      { title: 'Our Dining Table', search: 'Our Dining Table' },
      { title: 'We Best Love', search: 'We Best Love' },
    ],
  },
  {
    id: 'angst-healing',
    title: 'Angst & Healing',
    description: 'Emotional stories, comfort, and heartfelt resolutions.',
    tags: ['vibe:angst'],
    items: [
      { title: 'The Eighth Sense', search: 'The Eighth Sense' },
      { title: 'A Tale of Thousand Stars', search: 'A Tale of Thousand Stars' },
      { title: 'Moonlight Chicken', search: 'Moonlight Chicken' },
      { title: 'HIStory3: Make Our Days Count', search: 'HIStory3: Make Our Days Count' },
      { title: 'Until We Meet Again', search: 'Until We Meet Again' },
      { title: 'Manner of Death', search: 'Manner of Death' },
    ],
  },
];

async function lookupTmdbShow(query, apiKey) {
  if (!apiKey || !query) return null;
  try {
    const url = `https://api.themoviedb.org/3/search/tv?api_key=${apiKey}&query=${encodeURIComponent(
      query
    )}&language=en-US&page=1`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!resp.ok) return null;
    const data = await resp.json();
    const results = Array.isArray(data?.results) ? data.results : [];
    if (!results.length) return null;

    // Prefer an Asian show with a poster path if available
    const asianLangs = new Set(['th', 'ko', 'ja', 'zh', 'tl', 'cn']);
    const hit =
      results.find((r) => r.poster_path && asianLangs.has(r.original_language)) ||
      results.find((r) => r.poster_path) ||
      results[0];

    return {
      tmdbId: hit.id || null,
      posterUrl: hit.poster_path ? `https://image.tmdb.org/t/p/w342${hit.poster_path}` : null,
      rating: typeof hit.vote_average === 'number' && hit.vote_average > 0
        ? Number(hit.vote_average.toFixed(1))
        : null,
      year: hit.first_air_date ? String(hit.first_air_date).slice(0, 4) : null,
    };
  } catch {
    return null;
  }
}

async function resolveWithConcurrency(queries, apiKey, concurrency = 6) {
  const map = new Map();
  const queue = [...queries];
  async function worker() {
    while (queue.length > 0) {
      const q = queue.shift();
      if (!q) continue;
      const meta = await lookupTmdbShow(q, apiKey);
      if (meta) map.set(q, meta);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, queue.length || 1) }, () => worker());
  await Promise.all(workers);
  return map;
}

const jwt = require('jsonwebtoken');
const User = require('../models/User');
const WatchlistEntry = require('../models/WatchlistEntry');

async function buildEnrichedLists(force = false) {
  if (!force && PICKS_CACHE.lists && Date.now() - PICKS_CACHE.at < CACHE_TTL_MS) {
    return { lists: PICKS_CACHE.lists, cached: true, tmdbConfigured: Boolean(getTmdbKey()) };
  }

  const apiKey = getTmdbKey();
  const uniqueQueries = Array.from(
    new Set(CURATED_LISTS.flatMap((l) => l.items.map((it) => it.search || it.title)))
  );

  const metaMap = apiKey ? await resolveWithConcurrency(uniqueQueries, apiKey, 6) : new Map();

  const lists = CURATED_LISTS.map((list) => ({
    id: list.id,
    title: list.title,
    description: list.description,
    tags: list.tags,
    items: list.items.map((it) => {
      const key = it.search || it.title;
      const meta = metaMap.get(key) || null;
      return {
        title: it.title,
        tmdbId: meta?.tmdbId ? String(meta.tmdbId) : null,
        image: meta?.posterUrl || null,
        rating: meta?.rating ?? null,
        year: meta?.year || null,
      };
    }),
  }));

  if (apiKey) {
    PICKS_CACHE = { at: Date.now(), lists };
  }

  return { lists, cached: false, tmdbConfigured: Boolean(apiKey) };
}

exports.getEditorsPicks = async (req, res) => {
  try {
    const force = req.query.refresh === '1';
    const data = await buildEnrichedLists(force);
    res.json(data);
  } catch (err) {
    console.error('getEditorsPicks error:', err);
    res.status(500).json({ message: 'Failed to load picks' });
  }
};

function getOptionalUserId(req) {
  if (req.user?.id) return String(req.user.id);
  try {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
    if (!token || !process.env.JWT_SECRET) return '';
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    return decoded?.id ? String(decoded.id) : '';
  } catch {
    return '';
  }
}

exports.recommendDramas = async (req, res) => {
  try {
    const { query = '', region = '', trope = '', vibe = '', excludeWatchlist = true } = req.body || {};
    const { lists } = await buildEnrichedLists(false);

    const uid = getOptionalUserId(req);
    let watchedTmdb = new Set();
    let watchedTitles = new Set();
    let userPrefsTokens = [];

    if (uid) {
      const [me, wl] = await Promise.all([
        User.findById(uid).select('preferences').lean().catch(() => null),
        WatchlistEntry.find({ user: uid }).select('tmdbId title').lean().catch(() => []),
      ]);
      if (excludeWatchlist) {
        watchedTmdb = new Set((wl || []).map((w) => String(w.tmdbId)));
        watchedTitles = new Set((wl || []).map((w) => String(w.title || '').toLowerCase()));
      }
      userPrefsTokens = [
        ...(me?.preferences?.favoriteCountries || []),
        ...(me?.preferences?.favoriteGenres || []),
      ]
        .map((s) => String(s).toLowerCase())
        .filter(Boolean);
    }

    const rawText = [query, region, trope, vibe].join(' ').toLowerCase();
    const keywords = rawText
      .split(/[^a-z0-9]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 3);

    const tagAliases = {
      thailand: 'thai',
      korean: 'korean',
      korea: 'korean',
      japan: 'japanese',
      japanese: 'japanese',
      taiwan: 'taiwanese',
      taiwanese: 'taiwanese',
      enemies: 'enemies',
      friends: 'friends',
      cozy: 'sliceoflife',
      slice: 'sliceoflife',
      fluff: 'sliceoflife',
      slow: 'slowburn',
      angst: 'angst',
      healing: 'angst',
      school: 'school',
      college: 'school',
      university: 'school',
      workplace: 'workplace',
      office: 'workplace',
      thriller: 'thriller',
      mystery: 'thriller',
      action: 'thriller',
      mafia: 'thriller',
      fantasy: 'fantasy',
      supernatural: 'fantasy',
      historical: 'historical',
      period: 'historical',
      music: 'music',
      sports: 'sports',
      starter: 'beginner',
      beginner: 'beginner',
    };

    const expandedKeywords = Array.from(
      new Set(keywords.map((k) => tagAliases[k] || k))
    );

    const byDrama = new Map();

    for (const list of lists) {
      const listSearchBlob = `${list.title} ${list.description} ${(list.tags || []).join(' ')}`.toLowerCase();
      let listScore = 0;
      const listReasons = [];

      for (const kw of expandedKeywords) {
        if (listSearchBlob.includes(kw)) {
          listScore += 3;
          listReasons.push(list.title);
        }
      }

      if (keywords.length === 0) {
        for (const pref of userPrefsTokens) {
          const mapped = tagAliases[pref] || pref;
          if (listSearchBlob.includes(mapped)) {
            listScore += 2;
            listReasons.push(`Matches your ${pref} preference`);
          }
        }
      }

      for (const item of list.items) {
        if (excludeWatchlist) {
          if (item.tmdbId && watchedTmdb.has(String(item.tmdbId))) continue;
          if (watchedTitles.has(String(item.title || '').toLowerCase())) continue;
        }

        const existing = byDrama.get(item.title);
        const itemTitleHit = expandedKeywords.some((kw) =>
          item.title.toLowerCase().includes(kw)
        )
          ? 2
          : 0;
        const delta = listScore + itemTitleHit + (listScore === 0 && keywords.length === 0 ? 1 : 0);

        if (!existing) {
          byDrama.set(item.title, {
            ...item,
            score: delta,
            reasons: Array.from(new Set(listReasons.length ? listReasons : [list.title])),
          });
        } else {
          existing.score += delta;
          for (const r of listReasons) {
            if (!existing.reasons.includes(r)) existing.reasons.push(r);
          }
        }
      }
    }

    const sorted = Array.from(byDrama.values())
      .filter((d) => (keywords.length > 0 ? d.score > 0 : true))
      .sort((a, b) => b.score - a.score || (b.rating || 0) - (a.rating || 0))
      .slice(0, 6);

    const fallback =
      sorted.length > 0
        ? sorted
        : Array.from(byDrama.values())
            .sort((a, b) => (b.rating || 0) - (a.rating || 0))
            .slice(0, 6);

    res.json({
      items: fallback,
      matchedKeywords: expandedKeywords,
      usedFallback: sorted.length === 0,
    });
  } catch (err) {
    console.error('recommendDramas error:', err);
    res.status(500).json({ message: 'Failed to generate recommendations' });
  }
};

