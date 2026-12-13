const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { getDramas, getDramaById } = require('../controllers/dramaController');
const {
  listDramaComments,
  createDramaComment,
  toggleDramaCommentLike,
  deleteDramaComment,
} = require('../controllers/dramaCommentsController');

router.use(protect);

router.route('/').get(getDramas);

// Comment actions (must come before /:id)
router.post('/comments/:commentId/like', toggleDramaCommentLike);
router.delete('/comments/:commentId', deleteDramaComment);

router.route('/:id/comments')
  .get(listDramaComments)
  .post(createDramaComment);

router.route('/:id').get(getDramaById);

module.exports = router;
