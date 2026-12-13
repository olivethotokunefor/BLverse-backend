const express = require('express');
const router = express.Router();
const { protect, admin } = require('../middleware/auth');
const {
  createReport,
  listReports,
  updateReportStatus,
  listBlockedUsers,
  toggleBlockUser,
} = require('../controllers/moderationController');

router.use(protect);

// Reports
router.post('/reports', createReport);
router.get('/reports', admin, listReports);
router.patch('/reports/:id', admin, updateReportStatus);

// User Blocking
router.get('/blocks', listBlockedUsers);
router.post('/blocks/:userId', toggleBlockUser);

module.exports = router;

