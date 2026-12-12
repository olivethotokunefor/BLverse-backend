const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const WatchlistEntry = require('../models/WatchlistEntry');
const User = require('../models/User');

const ALLOWED_STATUSES = ['watching', 'want_to_watch', 'completed', 'dropped'];

function getOptionalUserId(req) {
  if (req.user && req.user.id) return String(req.user.id);
  let token = req.header('x-auth-token');
  if (!token) {
    const auth = req.header('authorization') || req.header('Authorization');
    if (auth && /^Bearer\s+/i.test(auth)) token = auth.replace(/^Bearer\s+/i, '').trim();
  }
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    return decoded && decoded.id ? String(decoded.id) : null;
  } catch {
    return null;
  }
}

// GET /api/watchlist?status=...
exports.getMyWatchlist = async (req, res) => {
  try {
    const q = { user: req.user.id };
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    if (ALLOWED_STATUSES.includes(status)) q.status = status;

    const items = await WatchlistEntry.find(q).sort({ updatedAt: -1 }).lean();
    res.json(items);
  } catch (err) {
    console.error('getMyWatchlist error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

// GET /api/watchlist/user/:userIdOrUsername
exports.getUserWatchlist = async (req, res) => {
  try {
    const { id } = req.params;
    let target = null;
    if (mongoose.isValidObjectId(id)) {
      target = await User.findById(id).select('_id');
    } else {
      target = await User.findOne({ username: id }).select('_id');
    }
    if (!target) return res.status(404).json({ message: 'User not found' });

    const items = await WatchlistEntry.find({ user: target._id })
      .sort({ updatedAt: -1 })
      .limit(50)
      .lean();
    res.json(items);
  } catch (err) {
    console.error('getUserWatchlist error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

// GET /api/watchlist/drama/:tmdbId
exports.getDramaStats = async (req, res) => {
  try {
    const tmdbId = Number(req.params.tmdbId);
    if (!Number.isFinite(tmdbId)) {
      return res.status(400).json({ message: 'Invalid TMDB id' });
    }

    const currentUserId = getOptionalUserId(req);

    const [statusAgg, ratingAgg, myEntry] = await Promise.all([
      WatchlistEntry.aggregate([
        { $match: { tmdbId } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      WatchlistEntry.aggregate([
        { $match: { tmdbId, rating: { $gt: 0 } } },
        { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } },
      ]),
      currentUserId
        ? WatchlistEntry.findOne({ user: currentUserId, tmdbId }).lean()
        : Promise.resolve(null),
    ]);

    const counts = { watching: 0, want_to_watch: 0, completed: 0, dropped: 0 };
    for (const row of statusAgg) {
      if (row._id in counts) counts[row._id] = row.count;
    }

    const ratingRow = ratingAgg[0];
    res.json({
      tmdbId,
      counts,
      averageRating: ratingRow ? Math.round(ratingRow.avg * 10) / 10 : 0,
      ratingsCount: ratingRow ? ratingRow.count : 0,
      myEntry: myEntry || null,
    });
  } catch (err) {
    console.error('getDramaStats error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

// PUT /api/watchlist/:tmdbId
exports.upsertWatchlistEntry = async (req, res) => {
  try {
    const tmdbId = Number(req.params.tmdbId);
    if (!Number.isFinite(tmdbId)) {
      return res.status(400).json({ message: 'Invalid TMDB id' });
    }

    const { title, posterPath, status, rating, episodesWatched, totalEpisodes, notes } = req.body || {};

    const cleanStatus = ALLOWED_STATUSES.includes(status) ? status : 'want_to_watch';
    const update = { status: cleanStatus };

    if (typeof title === 'string' && title.trim()) {
      update.title = title.trim().slice(0, 200);
    }
    if (typeof posterPath === 'string') {
      update.posterPath = posterPath.trim().slice(0, 300);
    }
    if (rating !== undefined && rating !== null) {
      const r = Math.max(0, Math.min(10, Number(rating) || 0));
      update.rating = Math.round(r * 10) / 10;
    }
    if (episodesWatched !== undefined && episodesWatched !== null) {
      update.episodesWatched = Math.max(0, Math.floor(Number(episodesWatched) || 0));
    }
    if (totalEpisodes !== undefined && totalEpisodes !== null) {
      update.totalEpisodes = Math.max(0, Math.floor(Number(totalEpisodes) || 0));
    }
    if (typeof notes === 'string') {
      update.notes = notes.trim().slice(0, 500);
    }

    // Require title only on insert if not already stored
    const existing = await WatchlistEntry.findOne({ user: req.user.id, tmdbId });
    if (!existing && !update.title) {
      return res.status(400).json({ message: 'Drama title is required' });
    }

    const entry = await WatchlistEntry.findOneAndUpdate(
      { user: req.user.id, tmdbId },
      { $set: update, $setOnInsert: { user: req.user.id, tmdbId } },
      { new: true, upsert: true }
    ).lean();

    res.json(entry);
  } catch (err) {
    console.error('upsertWatchlistEntry error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

// DELETE /api/watchlist/:tmdbId
exports.removeWatchlistEntry = async (req, res) => {
  try {
    const tmdbId = Number(req.params.tmdbId);
    if (!Number.isFinite(tmdbId)) {
      return res.status(400).json({ message: 'Invalid TMDB id' });
    }
    await WatchlistEntry.deleteOne({ user: req.user.id, tmdbId });
    res.json({ ok: true });
  } catch (err) {
    console.error('removeWatchlistEntry error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

