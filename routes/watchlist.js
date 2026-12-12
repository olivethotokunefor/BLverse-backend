const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const {
  getMyWatchlist,
  getUserWatchlist,
  getDramaStats,
  upsertWatchlistEntry,
  removeWatchlistEntry,
} = require('../controllers/watchlistController');

// Drama community stats (public with optional auth for myEntry)
router.get('/drama/:tmdbId', getDramaStats);

// Protected user watchlist endpoints
router.use(protect);

router.get('/', getMyWatchlist);
router.get('/user/:id', getUserWatchlist);
router.put('/:tmdbId', upsertWatchlistEntry);
router.delete('/:tmdbId', removeWatchlistEntry);

module.exports = router;

