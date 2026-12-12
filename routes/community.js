// routes/community.js
const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { communityPost, shipVote } = require('../middleware/rateLimiter');
const {
  getPosts,
  getPost,
  createPost,
  toggleLike,
  votePoll,
  getComments,
  getCommentById,
  createComment,
  updatePost,
  deletePost,
  updateComment,
  deleteComment,
  attachPostImage,
  stream,
  getFeed,
  getReplies,
  createReply,
  toggleCommentLike,
} = require('../controllers/communityController');
const multer = require('multer');

// Multer setup for image uploads: use memory storage so we can upload to Cloudinary/GridFS
const storage = multer.memoryStorage();

const fileFilter = (req, file, cb) => {
  const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm'];
  if (allowed.includes(file.mimetype)) cb(null, true);
  else cb(new Error('Only image files are allowed'));
};

const upload = multer({ storage, fileFilter, limits: { fileSize: 20 * 1024 * 1024 } });

// Server-Sent Events stream for realtime updates
router.get('/stream', stream);

// Public feed (view-only): allow unauthenticated users to read posts
router.get('/feed', getFeed);

// Public: single post lookup for deep linking and previews
router.get('/posts/:postId', getPost);

// Public: view comments without auth
router.get('/posts/:postId/comments', getComments);

// Public: lookup single comment metadata (post/parent) for deep linking
router.get('/comments/:commentId', getCommentById);

// Public: get replies
router.get('/comments/:commentId/replies', getReplies);

// Apply authentication middleware for all routes below
router.use(protect);

router.route('/posts')
  .get(getPosts)
  .post(communityPost, createPost);

router.post('/posts/:postId/likes/toggle', toggleLike);
router.post('/posts/:postId/poll/vote', shipVote, votePoll);

// Comments: POST under auth
router.route('/posts/:postId/comments')
  .post(createComment);

// Edit/Delete posts
router.patch('/posts/:postId', updatePost);
router.delete('/posts/:postId', deletePost);

// Edit/Delete comments
router.patch('/comments/:commentId', updateComment);
router.delete('/comments/:commentId', deleteComment);

// Attach image to a post
router.post('/posts/:postId/image', upload.single('image'), attachPostImage);

// Create reply
router.post('/comments/:commentId/replies', createReply);

// Comment/Reply likes
router.post('/comments/:commentId/likes/toggle', toggleCommentLike);

module.exports = router;
