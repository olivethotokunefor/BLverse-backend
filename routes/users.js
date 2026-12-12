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

// Protected routes
router.use(protect);

// Specific named routes MUST come before /:id
router.route('/profile')
  .put(profileValidator, updateProfile);

router.get('/search', searchUsers);
router.get('/suggested', getSuggestedUsers);
router.put('/onboarding', completeOnboarding);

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
