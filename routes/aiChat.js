const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { aiChat } = require('../middleware/rateLimiter');
const { getSession, appendMessage, askAi, clearSession } = require('../controllers/aiChatController');

router.use(protect);

router.get('/', getSession);
router.post('/ask', aiChat, askAi);
router.post('/messages', aiChat, appendMessage);
router.delete('/', clearSession);

module.exports = router;
