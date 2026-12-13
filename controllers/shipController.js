const mongoose = require('mongoose');
const Ship = require('../models/Ship');
const ShipBracket = require('../models/ShipBracket');

function getIsoWeekKey(date = new Date()) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function getSeasonKey(date = new Date()) {
  const year = date.getUTCFullYear();
  const q = Math.floor(date.getUTCMonth() / 3) + 1;
  return `${year}-Q${q}`;
}

function getNextMondayUtc(date = new Date()) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay(); // 0=Sun, 1=Mon
  const diff = day === 0 ? 1 : 8 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString();
}

let rolloverLock = false;

/**
 * Ensures weekly leaderboard resets cleanly once per ISO week,
 * recording the previous week's #1 ship in Hall of Fame before clearing weekly voters.
 */
async function ensureCurrentWeek() {
  const currentWeek = getIsoWeekKey();
  if (rolloverLock) return currentWeek;

  try {
    const staleShips = await Ship.find({
      $or: [{ weekKey: { $exists: false } }, { weekKey: '' }, { weekKey: { $ne: currentWeek } }],
    })
      .sort({ votesCount: -1 })
      .limit(100);

    if (staleShips.length === 0) return currentWeek;

    rolloverLock = true;

    // Backfill weekKey on uninitialized ships without wiping initial votes on first migration
    const uninitialized = staleShips.filter((s) => !s.weekKey);
    if (uninitialized.length > 0) {
      await Promise.all(
        uninitialized.map((s) =>
          Ship.updateOne(
            { _id: s._id },
            {
              $set: {
                weekKey: currentWeek,
                allTimeVotesCount: Math.max(s.allTimeVotesCount || 0, s.votesCount || 0),
              },
            }
          )
        )
      );
    }

    // Rollover genuinely expired previous-week ships
    const expired = staleShips.filter((s) => s.weekKey && s.weekKey !== currentWeek);
    if (expired.length > 0) {
      const prevWeek = expired[0].weekKey;
      const topWinner = expired.reduce(
        (best, cur) => ((cur.votesCount || 0) > (best?.votesCount || 0) ? cur : best),
        null
      );

      if (topWinner && (topWinner.votesCount || 0) > 0) {
        const alreadyArchived = await ShipBracket.findOne({
          kind: 'hall_of_fame',
          weekKey: prevWeek,
        });
        if (!alreadyArchived) {
          await ShipBracket.create({
            kind: 'hall_of_fame',
            weekKey: prevWeek,
            winningShip: topWinner._id,
            winnerName: topWinner.name,
            winnerDrama: topWinner.drama || '',
            winnerImageUrl: topWinner.imageUrl || '',
            winningVotes: topWinner.votesCount || 0,
          });
          await Ship.updateOne({ _id: topWinner._id }, { $inc: { weeklyWins: 1 } });
        }
      }

      await Ship.updateMany(
        { weekKey: { $ne: currentWeek, $ne: '' } },
        {
          $set: {
            votesCount: 0,
            voters: [],
            weekKey: currentWeek,
          },
        }
      );
    }
  } catch (err) {
    console.warn('Ship weekly rollover check warning:', err?.message);
  } finally {
    rolloverLock = false;
  }

  return currentWeek;
}

function serializeShip(s, userId) {
  return {
    _id: String(s._id),
    name: s.name,
    drama: s.drama || '',
    description: s.description || '',
    manifest: s.manifest || '',
    tropes: Array.isArray(s.tropes) ? s.tropes : [],
    imageUrl: s.imageUrl || '',
    votesCount: s.votesCount || 0,
    allTimeVotesCount: Math.max(s.allTimeVotesCount || 0, s.votesCount || 0),
    weeklyWins: s.weeklyWins || 0,
    weekKey: s.weekKey || getIsoWeekKey(),
    createdBy: s.createdBy ? String(s.createdBy) : null,
    votedByMe: userId
      ? (s.voters || []).some((v) => String(v) === String(userId))
      : false,
  };
}

// @desc    Get ships sorted by weekly or all-time votes
// @route   GET /api/ships
// @access  Private
exports.getShips = async (req, res) => {
  try {
    await ensureCurrentWeek();
    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 100);
    const q = (req.query.q || '').toString().trim();
    const sortBy = req.query.sort === 'alltime' ? 'alltime' : 'weekly';
    const userId = req.user && req.user.id;

    const filter = {};
    if (q) {
      const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [
        { name: regex },
        { drama: regex },
        { description: regex },
        { manifest: regex },
        { tropes: regex },
      ];
    }

    const sortSpec =
      sortBy === 'alltime'
        ? { allTimeVotesCount: -1, votesCount: -1, createdAt: -1 }
        : { votesCount: -1, allTimeVotesCount: -1, createdAt: -1 };

    const ships = await Ship.find(filter).sort(sortSpec).limit(limit).lean();
    res.json(ships.map((s) => serializeShip(s, userId)));
  } catch (error) {
    console.error('Get ships error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Get weekly reset metadata + Hall of Fame past weekly winners
// @route   GET /api/ships/hall-of-fame
// @access  Private
exports.getHallOfFame = async (req, res) => {
  try {
    const weekKey = await ensureCurrentWeek();
    const winners = await ShipBracket.find({ kind: 'hall_of_fame' })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();

    res.json({
      currentWeekKey: weekKey,
      nextResetAt: getNextMondayUtc(),
      winners,
    });
  } catch (error) {
    console.error('getHallOfFame error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Nominate / create a new ship
// @route   POST /api/ships
// @access  Private
exports.createShip = async (req, res) => {
  try {
    const weekKey = await ensureCurrentWeek();
    const { name, drama, description, manifest, tropes, imageUrl } = req.body || {};
    const cleanName = String(name || '').trim().slice(0, 100);
    if (!cleanName) {
      return res.status(400).json({ message: 'Ship name is required' });
    }

    const existing = await Ship.findOne({
      name: { $regex: new RegExp(`^${cleanName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
    });
    if (existing) {
      return res.status(409).json({ message: `"${existing.name}" is already on the leaderboard!` });
    }

    const cleanTropes = Array.isArray(tropes)
      ? tropes.map((t) => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 8)
      : String(tropes || '')
          .split(',')
          .map((t) => t.trim().slice(0, 40))
          .filter(Boolean)
          .slice(0, 8);

    const ship = await Ship.create({
      name: cleanName,
      drama: String(drama || '').trim().slice(0, 120),
      description: String(description || '').trim().slice(0, 500),
      manifest: String(manifest || '').trim().slice(0, 2000),
      tropes: cleanTropes,
      imageUrl: String(imageUrl || '').trim().slice(0, 500),
      votesCount: 1,
      allTimeVotesCount: 1,
      voters: [req.user.id],
      weekKey,
      createdBy: req.user.id,
    });

    res.status(201).json(serializeShip(ship.toObject(), req.user.id));
  } catch (error) {
    console.error('Create ship error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Update a ship's manifest / tropes (creator, admin, or filling an empty manifest)
// @route   PUT /api/ships/:id/manifest
// @access  Private
exports.updateShipManifest = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: 'Invalid ship id' });
    }

    const ship = await Ship.findById(id);
    if (!ship) return res.status(404).json({ message: 'Ship not found' });

    const isOwner = ship.createdBy && String(ship.createdBy) === String(req.user.id);
    const isAdmin = req.user.role === 'admin';
    const hasExistingManifest = Boolean(ship.manifest && ship.manifest.trim());
    if (hasExistingManifest && !isOwner && !isAdmin) {
      return res.status(403).json({ message: 'Only the ship nominator can edit an existing manifest' });
    }

    const { manifest, description, tropes } = req.body || {};
    if (manifest !== undefined) {
      ship.manifest = String(manifest).trim().slice(0, 2000);
    }
    if (description !== undefined) {
      ship.description = String(description).trim().slice(0, 500);
    }
    if (tropes !== undefined) {
      ship.tropes = Array.isArray(tropes)
        ? tropes.map((t) => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 8)
        : String(tropes)
            .split(',')
            .map((t) => t.trim().slice(0, 40))
            .filter(Boolean)
            .slice(0, 8);
    }

    await ship.save();
    res.json(serializeShip(ship.toObject(), req.user.id));
  } catch (error) {
    console.error('updateShipManifest error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Toggle vote for a ship (vote / un-vote)
// @route   POST /api/ships/:id/vote
// @access  Private
exports.voteShip = async (req, res) => {
  try {
    await ensureCurrentWeek();
    const { id } = req.params;
    const userId = req.user.id;

    const ship = await Ship.findById(id);
    if (!ship) {
      return res.status(404).json({ message: 'Ship not found' });
    }

    const alreadyVoted = ship.voters.some((v) => String(v) === String(userId));

    if (alreadyVoted) {
      ship.voters = ship.voters.filter((v) => String(v) !== String(userId));
      ship.votesCount = Math.max(0, ship.votesCount - 1);
      ship.allTimeVotesCount = Math.max(0, (ship.allTimeVotesCount || ship.votesCount) - 1);
    } else {
      ship.voters.push(userId);
      ship.votesCount += 1;
      ship.allTimeVotesCount = Math.max(ship.allTimeVotesCount || 0, ship.votesCount - 1) + 1;
    }

    await ship.save();
    res.json(serializeShip(ship.toObject(), userId));
  } catch (error) {
    console.error('Vote ship error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

function serializeBracket(doc, userId) {
  const uid = userId ? String(userId) : '';
  return {
    _id: String(doc._id),
    seasonKey: doc.seasonKey,
    title: doc.title,
    currentRound: doc.currentRound,
    totalRounds: doc.totalRounds,
    roundStartedAt: doc.roundStartedAt,
    status: doc.status,
    championName: doc.championName || '',
    championDrama: doc.championDrama || '',
    matchups: (doc.matchups || []).map((m) => {
      const votesA = Array.isArray(m.shipA?.votes) ? m.shipA.votes : [];
      const votesB = Array.isArray(m.shipB?.votes) ? m.shipB.votes : [];
      const myChoice = uid
        ? votesA.some((v) => String(v) === uid)
          ? 'A'
          : votesB.some((v) => String(v) === uid)
          ? 'B'
          : null
        : null;
      return {
        matchId: m.matchId,
        round: m.round,
        shipA: {
          shipId: m.shipA?.shipId ? String(m.shipA.shipId) : null,
          name: m.shipA?.name || '',
          drama: m.shipA?.drama || '',
          imageUrl: m.shipA?.imageUrl || '',
          votesCount: votesA.length,
        },
        shipB: {
          shipId: m.shipB?.shipId ? String(m.shipB.shipId) : null,
          name: m.shipB?.name || '',
          drama: m.shipB?.drama || '',
          imageUrl: m.shipB?.imageUrl || '',
          votesCount: votesB.length,
        },
        myChoice,
        winnerShipId: m.winnerShipId ? String(m.winnerShipId) : null,
        winnerName: m.winnerName || '',
      };
    }),
  };
}

const DEFAULT_BRACKET_SEEDS = [
  { name: 'KinnPorsche', drama: 'KinnPorsche', imageUrl: '' },
  { name: 'PatPran', drama: 'Bad Buddy', imageUrl: '' },
  { name: 'Sangwoo x Jaeyoung', drama: 'Semantic Error', imageUrl: '' },
  { name: 'TinnGun', drama: 'My School President', imageUrl: '' },
  { name: 'Adachi x Kurosawa', drama: 'Cherry Magic!', imageUrl: '' },
  { name: 'PhuphaTian', drama: 'A Tale of Thousand Stars', imageUrl: '' },
  { name: 'Lan Zhan x Wei Ying', drama: 'The Untamed', imageUrl: '' },
  { name: 'JaeWon x JiHyun', drama: 'The Eighth Sense', imageUrl: '' },
];

async function getOrCreateActiveBracket() {
  const seasonKey = getSeasonKey();
  let bracket = await ShipBracket.findOne({ kind: 'seasonal_bracket', seasonKey });

  if (!bracket) {
    const topShips = await Ship.find().sort({ allTimeVotesCount: -1, votesCount: -1 }).limit(8).lean();
    const entrants = topShips.map((s) => ({
      shipId: s._id,
      name: s.name,
      drama: s.drama || '',
      imageUrl: s.imageUrl || '',
    }));

    for (const seed of DEFAULT_BRACKET_SEEDS) {
      if (entrants.length >= 8) break;
      if (!entrants.some((e) => e.name.toLowerCase() === seed.name.toLowerCase())) {
        entrants.push(seed);
      }
    }

    const r1 = [];
    for (let i = 0; i < 4; i++) {
      const a = entrants[i * 2];
      const b = entrants[i * 2 + 1];
      if (!a || !b) break;
      r1.push({
        matchId: `r1-m${i + 1}`,
        round: 1,
        shipA: { ...a, votes: [] },
        shipB: { ...b, votes: [] },
      });
    }

    bracket = await ShipBracket.create({
      kind: 'seasonal_bracket',
      seasonKey,
      title: `Seasonal Couple Bracket (${seasonKey})`,
      currentRound: 1,
      totalRounds: 3,
      roundStartedAt: new Date(),
      status: 'active',
      matchups: r1,
    });
  }

  // Advance round automatically after 7 days per round
  const ROUND_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
  if (
    bracket.status === 'active' &&
    bracket.roundStartedAt &&
    Date.now() - new Date(bracket.roundStartedAt).getTime() >= ROUND_DURATION_MS
  ) {
    await advanceBracketRoundInternal(bracket);
  }

  return bracket;
}

async function advanceBracketRoundInternal(bracket) {
  if (bracket.status === 'completed') return bracket;

  const cur = bracket.currentRound;
  const curMatches = bracket.matchups.filter((m) => m.round === cur);
  const winners = [];

  for (const m of curMatches) {
    const aVotes = (m.shipA?.votes || []).length;
    const bVotes = (m.shipB?.votes || []).length;
    const picked = bVotes > aVotes ? m.shipB : m.shipA;
    m.winnerShipId = picked.shipId || null;
    m.winnerName = picked.name || '';
    winners.push({
      shipId: picked.shipId || undefined,
      name: picked.name || '',
      drama: picked.drama || '',
      imageUrl: picked.imageUrl || '',
    });
  }

  if (cur >= bracket.totalRounds || winners.length <= 1) {
    const champ = winners[0];
    bracket.status = 'completed';
    bracket.championName = champ?.name || '';
    bracket.championDrama = champ?.drama || '';
    await bracket.save();
    return bracket;
  }

  const nextRound = cur + 1;
  for (let i = 0; i < Math.floor(winners.length / 2); i++) {
    bracket.matchups.push({
      matchId: `r${nextRound}-m${i + 1}`,
      round: nextRound,
      shipA: { ...winners[i * 2], votes: [] },
      shipB: { ...winners[i * 2 + 1], votes: [] },
    });
  }

  bracket.currentRound = nextRound;
  bracket.roundStartedAt = new Date();
  await bracket.save();
  return bracket;
}

// @desc    Get current seasonal couple bracket
// @route   GET /api/ships/bracket
// @access  Private
exports.getSeasonalBracket = async (req, res) => {
  try {
    const bracket = await getOrCreateActiveBracket();
    res.json(serializeBracket(bracket.toObject(), req.user?.id));
  } catch (error) {
    console.error('getSeasonalBracket error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Vote in a bracket matchup
// @route   POST /api/ships/bracket/vote
// @access  Private
exports.voteBracketMatchup = async (req, res) => {
  try {
    const { matchId, choice } = req.body || {};
    if (!matchId || (choice !== 'A' && choice !== 'B')) {
      return res.status(400).json({ message: 'matchId and choice ("A" or "B") required' });
    }

    const bracket = await getOrCreateActiveBracket();
    if (bracket.status === 'completed') {
      return res.status(400).json({ message: 'This seasonal bracket is already completed' });
    }

    const match = bracket.matchups.find((m) => m.matchId === matchId);
    if (!match) return res.status(404).json({ message: 'Matchup not found' });
    if (match.round !== bracket.currentRound) {
      return res.status(400).json({ message: 'Voting for this round has closed' });
    }

    const uid = String(req.user.id);
    match.shipA.votes = (match.shipA.votes || []).filter((v) => String(v) !== uid);
    match.shipB.votes = (match.shipB.votes || []).filter((v) => String(v) !== uid);

    if (choice === 'A') {
      match.shipA.votes.push(req.user.id);
    } else {
      match.shipB.votes.push(req.user.id);
    }

    await bracket.save();
    res.json(serializeBracket(bracket.toObject(), req.user.id));
  } catch (error) {
    console.error('voteBracketMatchup error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// Expose weekly rollover helper for background scheduler
exports.ensureCurrentWeek = ensureCurrentWeek;
