const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { shipVote, communityPost } = require('../middleware/rateLimiter');
const {
  getShips,
  getHallOfFame,
  createShip,
  updateShipManifest,
  voteShip,
  getSeasonalBracket,
  voteBracketMatchup,
} = require('../controllers/shipController');

router.use(protect);

router.get('/hall-of-fame', getHallOfFame);
router.get('/bracket', getSeasonalBracket);
router.post('/bracket/vote', shipVote, voteBracketMatchup);

router.route('/')
  .get(getShips)
  .post(communityPost, createShip);

router.put('/:id/manifest', updateShipManifest);

// Rate-limited voting — prevents vote inflation scripts
router.route('/:id/vote').post(shipVote, voteShip);

module.exports = router;
