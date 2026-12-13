const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const {
  listWatchParties,
  createWatchParty,
  getWatchParty,
  sendWatchMessage,
  syncWatchTimer,
} = require('../controllers/watchPartyController');

router.use(protect);

router.get('/', listWatchParties);
router.post('/', createWatchParty);
router.get('/:id', getWatchParty);
router.post('/:id/messages', sendWatchMessage);
router.post('/:id/sync', syncWatchTimer);

module.exports = router;

