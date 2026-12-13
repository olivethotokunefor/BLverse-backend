const express = require('express');
const router = express.Router();
const { protect, admin } = require('../middleware/auth');
const { profileValidator } = require('../middleware/validators');
const {
  getUsers,
  getUserById,
  updateProfile,
  deleteUser,
  searchUsers,
  getSuggestedUsers,
  completeOnboarding,
  toggleFollow,
} = require('../controllers/userController');
const { trackProfileView } = require('../controllers/notificationsController');
const { gatherWeeklyHighlights, sendDigestToUser, runWeeklyDigestJob } = require('../services/digestService');
const User = require('../models/User');

// Protected routes
router.use(protect);

// Specific named routes MUST come before /:id
router.route('/profile')
  .put(profileValidator, updateProfile);

router.get('/search', searchUsers);
router.get('/suggested', getSuggestedUsers);
router.put('/onboarding', completeOnboarding);

// Send current week's "What's Hot" digest to the signed-in user (or broadcast if admin & ?all=1)
router.post('/digest/send', async (req, res) => {
  try {
    if (req.query.all === '1' && req.user.role === 'admin') {
      const result = await runWeeklyDigestJob({ forceDayCheck: false });
      return res.json({ ok: true, ...result });
    }
    const me = await User.findById(req.user.id).select('_id email username').lean();
    if (!me || !me.email) return res.status(404).json({ message: 'User email not found' });
    const highlights = await gatherWeeklyHighlights();
    await sendDigestToUser(me, highlights);
    return res.json({ ok: true, sentTo: me.email });
  } catch (err) {
    console.error('digest/send error:', err);
    return res.status(500).json({ message: err?.message || 'Failed to send weekly digest email' });
  }
});

// Social actions
router.post('/:id/follow', toggleFollow);
router.post('/:id/profile-view', trackProfileView);

router.route('/:id')
  .get(getUserById);

// Admin routes
router.use(admin);

router.route('/')
  .get(getUsers);

router.route('/:id')
  .delete(deleteUser);

module.exports = router;
