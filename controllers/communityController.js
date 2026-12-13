// controllers/communityController.js
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');
const CommunityPost = require('../models/CommunityPost');
const PostLike = require('../models/PostLike');
const PostComment = require('../models/PostComment');
const PostCommentLike = require('../models/PostCommentLike');
const { createNotification, createMentionNotifications } = require('./notificationsController');

const ALLOWED_CATEGORIES = ['discussion', 'rec', 'fanart', 'question', 'news', 'meme'];

// --- Simple in-memory SSE hub ---
const sseClients = new Set();
function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try { res.write(payload); } catch (_) {}
  }
}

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
  } catch (_) {
    return null;
  }
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function serializePoll(poll, currentUserId) {
  if (!poll || !Array.isArray(poll.options) || poll.options.length < 2) return undefined;
  let totalVotes = 0;
  let userVotedOptionIndex = null;

  const options = poll.options.map((opt, idx) => {
    const votesArr = Array.isArray(opt.votes) ? opt.votes : [];
    const votesCount = votesArr.length;
    totalVotes += votesCount;
    if (currentUserId && votesArr.some((uid) => String(uid) === String(currentUserId))) {
      userVotedOptionIndex = idx;
    }
    return {
      _id: opt._id ? String(opt._id) : undefined,
      text: opt.text || '',
      votesCount,
    };
  });

  return {
    question: poll.question || '',
    options,
    totalVotes,
    endsAt: poll.endsAt ? new Date(poll.endsAt).toISOString() : null,
    ...(currentUserId ? { userVotedOptionIndex } : {}),
  };
}

function serializePost(p, { currentUserId = null, likedSet = null, commentsCount = 0 } = {}) {
  const authorObj = p.user && typeof p.user === 'object' ? p.user : null;
  return {
    _id: p._id,
    user: {
      _id: authorObj?._id || p.user || '',
      username: authorObj?.username || 'Anonymous',
      profile: {
        fullName: authorObj?.profile?.fullName || undefined,
        bio: authorObj?.profile?.bio || undefined,
        avatar: authorObj?.profile?.avatar || undefined,
        location: authorObj?.profile?.location || undefined,
      },
    },
    content: p.content || '',
    tags: Array.isArray(p.tags) ? p.tags : [],
    category: ALLOWED_CATEGORIES.includes(p.category) ? p.category : 'discussion',
    hasSpoiler: !!p.hasSpoiler,
    spoilerLabel: p.spoilerLabel || '',
    poll: serializePoll(p.poll, currentUserId),
    likesCount: typeof p.likesCount === 'number' ? p.likesCount : 0,
    commentsCount,
    createdAt: p.createdAt ? new Date(p.createdAt).toISOString() : new Date().toISOString(),
    mediaUrl: p.mediaUrl || undefined,
    likedByMe: currentUserId && likedSet ? likedSet.has(String(p._id)) : undefined,
  };
}

function sanitizePollInput(pollInput, fallbackQuestion) {
  if (!pollInput || typeof pollInput !== 'object') return { poll: undefined, error: null };
  const rawOptions = Array.isArray(pollInput.options) ? pollInput.options : [];
  const cleanOptions = rawOptions
    .map((o) => (typeof o === 'string' ? o : o?.text))
    .map((t) => String(t || '').trim().slice(0, 100))
    .filter(Boolean);

  if (cleanOptions.length < 2) {
    return { poll: undefined, error: 'A poll must have at least 2 non-empty options.' };
  }
  if (cleanOptions.length > 6) {
    return { poll: undefined, error: 'A poll can have at most 6 options.' };
  }

  const question = String(pollInput.question || fallbackQuestion || '').trim().slice(0, 220);
  if (!question) {
    return { poll: undefined, error: 'Poll question is required.' };
  }

  let endsAt = null;
  if (pollInput.durationHours && Number(pollInput.durationHours) > 0) {
    const hours = Math.min(Number(pollInput.durationHours), 24 * 30);
    endsAt = new Date(Date.now() + hours * 60 * 60 * 1000);
  } else if (pollInput.endsAt) {
    const parsed = new Date(pollInput.endsAt);
    if (!Number.isNaN(parsed.getTime())) endsAt = parsed;
  }

  return {
    poll: {
      question,
      options: cleanOptions.map((text) => ({ text, votes: [] })),
      endsAt,
    },
    error: null,
  };
}

exports.stream = (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(`event: ping\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);
  sseClients.add(res);

  // Keepalive heartbeat every 25s so proxies/Render don't drop idle SSE connections
  const heartbeat = setInterval(() => {
    try {
      res.write(`: keepalive ${Date.now()}\n\n`);
    } catch (_) {
      clearInterval(heartbeat);
      sseClients.delete(res);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });
};

// @desc    Paginated feed with optional tag and category filter
// @route   GET /api/community/feed
// @access  Public (with optional auth)
exports.getFeed = async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 20, 50);
    const tag = typeof req.query.tag === 'string' && req.query.tag.trim() ? req.query.tag.trim() : null;
    const category =
      typeof req.query.category === 'string' && ALLOWED_CATEGORIES.includes(req.query.category.trim())
        ? req.query.category.trim()
        : null;
    const scope = req.query.scope === 'following' ? 'following' : 'explore';
    const cursorCreatedAt = req.query.cursorCreatedAt ? new Date(req.query.cursorCreatedAt) : null;
    const cursorId = req.query.cursorId || null;

    const currentUserId = getOptionalUserId(req);

    const q = {};
    let blockedIds = [];
    if (currentUserId) {
      const meBlockDoc = await User.findById(currentUserId).select('blockedUsers').lean();
      blockedIds = Array.isArray(meBlockDoc?.blockedUsers) ? meBlockDoc.blockedUsers : [];
    }

    if (scope === 'following') {
      if (!currentUserId) {
        return res.json({ items: [], nextCursor: undefined });
      }
      const me = await User.findById(currentUserId).select('following').lean();
      const blockedSet = new Set(blockedIds.map(String));
      const followingIds = (Array.isArray(me?.following) ? me.following : []).filter(
        (id) => !blockedSet.has(String(id))
      );
      if (followingIds.length === 0) {
        return res.json({ items: [], nextCursor: undefined });
      }
      q.user = { $in: followingIds };
    } else if (blockedIds.length > 0) {
      q.user = { $nin: blockedIds };
    }
    if (tag) q.tags = { $regex: new RegExp(`^${escapeRegex(tag)}$`, 'i') };
    if (category) q.category = category;
    if (cursorCreatedAt && !Number.isNaN(cursorCreatedAt.getTime())) {
      q.$or = [
        { createdAt: { $lt: cursorCreatedAt } },
        { createdAt: cursorCreatedAt, _id: { $lt: cursorId } },
      ];
    }

    const posts = await CommunityPost.find(q)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .populate('user', 'username profile');

    let likedSet = new Set();
    if (currentUserId && posts.length) {
      const likes = await PostLike.find({ post: { $in: posts.map((p) => p._id) }, user: currentUserId }).select('post');
      likedSet = new Set(likes.map((l) => String(l.post)));
    }

    const postIds = posts.map((p) => p._id);
    const commentsCounts = postIds.length
      ? await PostComment.aggregate([
          { $match: { post: { $in: postIds }, parent: null } },
          { $group: { _id: '$post', count: { $sum: 1 } } },
        ])
      : [];
    const commentsMap = new Map(commentsCounts.map((c) => [String(c._id), c.count]));

    const items = posts.map((p) =>
      serializePost(p, {
        currentUserId,
        likedSet,
        commentsCount: commentsMap.get(String(p._id)) || 0,
      })
    );

    const last = posts[posts.length - 1];
    const nextCursor = last
      ? { cursorCreatedAt: last.createdAt.toISOString(), cursorId: String(last._id) }
      : undefined;

    return res.json({ items, nextCursor });
  } catch (error) {
    console.error('Get feed error:', error);
    const msg = (error && error.message) || 'Server error';
    return res.status(500).json({ message: process.env.NODE_ENV !== 'production' ? msg : 'Server error' });
  }
};

// @desc    Get single post by ID
// @route   GET /api/community/posts/:postId
// @access  Public (with optional auth)
exports.getPost = async (req, res) => {
  try {
    const { postId } = req.params;
    if (!mongoose.isValidObjectId(postId)) {
      return res.status(400).json({ message: 'Invalid post ID' });
    }
    const post = await CommunityPost.findById(postId).populate('user', 'username profile');
    if (!post) return res.status(404).json({ message: 'Post not found' });

    const currentUserId = getOptionalUserId(req);
    let likedSet = new Set();
    if (currentUserId) {
      const like = await PostLike.findOne({ post: post._id, user: currentUserId }).select('_id');
      if (like) likedSet.add(String(post._id));
    }
    const commentsCount = await PostComment.countDocuments({ post: post._id, parent: null });

    return res.json(serializePost(post, { currentUserId, likedSet, commentsCount }));
  } catch (error) {
    console.error('Get post error:', error);
    return res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Get recent community posts
// @route   GET /api/community/posts
// @access  Private
exports.getPosts = async (req, res) => {
  try {
    const max = Math.min(parseInt(req.query.limit, 10) || 50, 200);
    const currentUserId = getOptionalUserId(req);

    const posts = await CommunityPost.find()
      .sort({ createdAt: -1 })
      .limit(max)
      .populate('user', 'username profile');

    let likedSet = new Set();
    if (currentUserId && posts.length) {
      const likes = await PostLike.find({ post: { $in: posts.map((p) => p._id) }, user: currentUserId }).select('post');
      likedSet = new Set(likes.map((l) => String(l.post)));
    }

    const postIds = posts.map((p) => p._id);
    const commentsCounts = postIds.length
      ? await PostComment.aggregate([
          { $match: { post: { $in: postIds }, parent: null } },
          { $group: { _id: '$post', count: { $sum: 1 } } },
        ])
      : [];
    const commentsMap = new Map(commentsCounts.map((c) => [String(c._id), c.count]));

    const items = posts.map((p) =>
      serializePost(p, {
        currentUserId,
        likedSet,
        commentsCount: commentsMap.get(String(p._id)) || 0,
      })
    );

    return res.json(items);
  } catch (error) {
    console.error('Get community posts error:', error);
    const msg = (error && error.message) || 'Server error';
    return res.status(500).json({ message: process.env.NODE_ENV !== 'production' ? msg : 'Server error' });
  }
};

// @desc    Create a community post (supports categories, spoiler warnings, and polls)
// @route   POST /api/community/posts
// @access  Private
exports.createPost = async (req, res) => {
  try {
    const { content, tags, category, hasSpoiler, spoilerLabel, poll } = req.body || {};

    if (!content || !String(content).trim()) {
      return res.status(400).json({ message: 'Content is required' });
    }

    const mongoUser = await User.findById(req.user?.id).select('username profile');
    if (!mongoUser) {
      return res.status(404).json({ message: 'User not found in database' });
    }

    const tagList = Array.isArray(tags)
      ? tags.map((t) => String(t).trim()).filter(Boolean)
      : typeof tags === 'string'
      ? tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
      : [];

    const cleanCategory =
      typeof category === 'string' && ALLOWED_CATEGORIES.includes(category.trim())
        ? category.trim()
        : 'discussion';

    const { poll: cleanPoll, error: pollError } = sanitizePollInput(poll, content);
    if (pollError) {
      return res.status(400).json({ message: pollError });
    }

    const created = await CommunityPost.create({
      user: req.user.id,
      content: String(content).trim(),
      tags: tagList,
      category: cleanCategory,
      hasSpoiler: !!hasSpoiler,
      spoilerLabel: typeof spoilerLabel === 'string' ? spoilerLabel.trim().slice(0, 100) : '',
      ...(cleanPoll ? { poll: cleanPoll } : {}),
      likesCount: 0,
    });

    const populated = created.toObject();
    populated.user = mongoUser;

    const response = serializePost(populated, {
      currentUserId: String(req.user.id),
      commentsCount: 0,
    });
    // Broadcast without user-specific likedByMe/userVotedOptionIndex
    const broadcastPayload = serializePost(populated, { currentUserId: null, commentsCount: 0 });
    broadcast('post_created', broadcastPayload);

    // Mention notifications in post content
    try {
      await createMentionNotifications({
        actorId: req.user.id,
        entityType: 'community_post',
        entityId: created._id,
        url: `/community#post-${String(created._id)}`,
        text: created.content,
      });
    } catch (e) {
      console.error('post mention notification error', e);
    }

    res.status(201).json(response);
  } catch (error) {
    console.error('Create community post error:', error);
    const msg = (error && error.message) || 'Server error';
    return res.status(500).json({ message: process.env.NODE_ENV !== 'production' ? msg : 'Server error' });
  }
};

// @desc    Update a community post
// @route   PATCH /api/community/posts/:postId
// @access  Private
exports.updatePost = async (req, res) => {
  try {
    const { postId } = req.params;
    const { content, tags, category, hasSpoiler, spoilerLabel } = req.body || {};

    const post = await CommunityPost.findById(postId);
    if (!post) {
      return res.status(404).json({ message: 'Post not found' });
    }
    if (String(post.user) !== String(req.user.id)) {
      return res.status(403).json({ message: 'Forbidden' });
    }

    if (typeof content === 'string' && content.trim()) post.content = content.trim();
    if (Array.isArray(tags)) post.tags = tags.map((t) => String(t).trim()).filter(Boolean);
    else if (typeof tags === 'string') post.tags = tags.split(',').map((t) => t.trim()).filter(Boolean);
    if (typeof category === 'string' && ALLOWED_CATEGORIES.includes(category.trim())) {
      post.category = category.trim();
    }
    if (typeof hasSpoiler === 'boolean') post.hasSpoiler = hasSpoiler;
    if (typeof spoilerLabel === 'string') post.spoilerLabel = spoilerLabel.trim().slice(0, 100);

    await post.save();

    const commentsCount = await PostComment.countDocuments({ post: postId, parent: null });
    const mongoUser = await User.findById(req.user.id).select('username profile');
    const obj = post.toObject();
    obj.user = mongoUser;

    const response = serializePost(obj, { currentUserId: String(req.user.id), commentsCount });
    broadcast('post_updated', serializePost(obj, { currentUserId: null, commentsCount }));
    return res.json(response);
  } catch (error) {
    console.error('Update community post error:', error);
    const msg = (error && error.message) || 'Server error';
    return res.status(500).json({ message: process.env.NODE_ENV !== 'production' ? msg : 'Server error' });
  }
};

// @desc    Vote / switch / un-vote on a community post poll
// @route   POST /api/community/posts/:postId/poll/vote
// @access  Private
exports.votePoll = async (req, res) => {
  try {
    const { postId } = req.params;
    const { optionIndex } = req.body || {};
    const userId = String(req.user.id);

    const post = await CommunityPost.findById(postId);
    if (!post) return res.status(404).json({ message: 'Post not found' });
    if (!post.poll || !Array.isArray(post.poll.options) || post.poll.options.length < 2) {
      return res.status(400).json({ message: 'This post does not have a poll' });
    }
    if (post.poll.endsAt && new Date(post.poll.endsAt).getTime() < Date.now()) {
      return res.status(400).json({ message: 'This poll has ended' });
    }

    const idx = Number(optionIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= post.poll.options.length) {
      return res.status(400).json({ message: 'Invalid poll option' });
    }

    const wasAlreadyOnTarget = (post.poll.options[idx].votes || []).some(
      (uid) => String(uid) === userId
    );

    // Remove user's vote from all options first
    for (const opt of post.poll.options) {
      opt.votes = (opt.votes || []).filter((uid) => String(uid) !== userId);
    }

    // If they clicked a different option (or hadn't voted yet), add their vote there
    if (!wasAlreadyOnTarget) {
      post.poll.options[idx].votes.push(req.user.id);
    }

    await post.save();

    const forCaller = serializePoll(post.poll, userId);
    const forBroadcast = serializePoll(post.poll, null);
    broadcast('poll_updated', { postId: String(post._id), poll: forBroadcast });

    return res.json({ postId: String(post._id), poll: forCaller });
  } catch (error) {
    console.error('Vote poll error:', error);
    return res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Delete a community post
// @route   DELETE /api/community/posts/:postId
// @access  Private
exports.deletePost = async (req, res) => {
  try {
    const { postId } = req.params;
    const post = await CommunityPost.findById(postId).select('user');
    if (!post) {
      return res.status(404).json({ message: 'Post not found' });
    }
    if (String(post.user) !== String(req.user.id)) {
      return res.status(403).json({ message: 'Forbidden' });
    }

    await Promise.all([
      PostLike.deleteMany({ post: postId }),
      PostComment.deleteMany({ post: postId }),
      CommunityPost.deleteOne({ _id: postId }),
    ]);

    broadcast('post_deleted', { postId });
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete community post error:', error);
    const msg = (error && error.message) || 'Server error';
    return res.status(500).json({ message: process.env.NODE_ENV !== 'production' ? msg : 'Server error' });
  }
};

// @desc    Attach image to a post
// @route   POST /api/community/posts/:postId/image
// @access  Private
exports.attachPostImage = async (req, res) => {
  try {
    const { postId } = req.params;
    const post = await CommunityPost.findById(postId);
    if (!post) {
      return res.status(404).json({ message: 'Post not found' });
    }
    if (String(post.user) !== String(req.user.id)) {
      return res.status(403).json({ message: 'Forbidden' });
    }
    if (!req.file) {
      return res.status(400).json({ message: 'Image is required' });
    }

    try {
      const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET, CLOUDINARY_FOLDER_POSTS } = process.env;
      if (!(CLOUDINARY_CLOUD_NAME && CLOUDINARY_API_KEY && CLOUDINARY_API_SECRET)) {
        return res.status(500).json({ message: 'Cloud storage not configured' });
      }

      const cloudinary = require('cloudinary').v2;
      try {
        cloudinary.config({
          cloud_name: CLOUDINARY_CLOUD_NAME,
          api_key: CLOUDINARY_API_KEY,
          api_secret: CLOUDINARY_API_SECRET,
          secure: true,
        });
      } catch (e) {}

      const path = require('path');
      const ext = path.extname(req.file.originalname || '').toLowerCase();
      const base = String(path.basename(req.file.originalname || 'upload', ext)).replace(/[^a-zA-Z0-9_-]/g, '_');
      const publicId = `${Date.now()}_${base}`;
      const folder = CLOUDINARY_FOLDER_POSTS || 'blverse/community';

      const result = await new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream({ folder, resource_type: 'image', public_id: publicId }, (err, data) => (err ? reject(err) : resolve(data)));
        stream.end(req.file.buffer);
      });

      if (!result || !result.secure_url) {
        throw new Error('Cloudinary upload failed');
      }

      try {
        const Media = require('../models/Media');
        await Media.create({
          url: result.secure_url,
          publicId: result.public_id,
          resourceType: result.resource_type || 'image',
          format: result.format || '',
          bytes: result.bytes || 0,
          duration: result.duration || 0,
          width: result.width || 0,
          height: result.height || 0,
          createdBy: req.user ? req.user.id : undefined,
        });
      } catch (e) {
        console.warn('Failed to create Media document:', e && e.message ? e.message : e);
      }

      post.mediaUrl = result.secure_url;
      await post.save();

      const commentsCount = await PostComment.countDocuments({ post: postId, parent: null });
      const mongoUser = await User.findById(req.user.id).select('username profile');
      const obj = post.toObject();
      obj.user = mongoUser;

      const response = serializePost(obj, { currentUserId: String(req.user.id), commentsCount });
      broadcast('post_updated', serializePost(obj, { currentUserId: null, commentsCount }));
      return res.json(response);
    } catch (err) {
      console.error('Attach post image (cloud) error:', err);
      const msg = (err && err.message) || 'Upload failed';
      return res.status(500).json({ message: process.env.NODE_ENV !== 'production' ? msg : 'Upload failed' });
    }
  } catch (error) {
    console.error('Attach post image error:', error);
    const msg = (error && error.message) || 'Server error';
    return res.status(500).json({ message: process.env.NODE_ENV !== 'production' ? msg : 'Server error' });
  }
};

// @desc    Toggle like on a post
// @route   POST /api/community/posts/:postId/likes/toggle
// @access  Private
exports.toggleLike = async (req, res) => {
  try {
    const { postId } = req.params;
    const userId = String(req.user.id);

    const post = await CommunityPost.findById(postId).select('_id user');
    if (!post) {
      return res.status(404).json({ message: 'Post not found' });
    }

    const existing = await PostLike.findOne({ post: postId, user: userId });
    let liked;
    if (existing) {
      await PostLike.deleteOne({ _id: existing._id });
      liked = false;
    } else {
      try {
        await PostLike.create({ post: postId, user: userId });
        liked = true;
      } catch (e) {
        if (e && e.code === 11000) {
          liked = true;
        } else {
          throw e;
        }
      }
    }

    const exactCount = await PostLike.countDocuments({ post: postId });
    await CommunityPost.updateOne({ _id: postId }, { $set: { likesCount: exactCount } });
    const out = { likesCount: exactCount, liked };
    broadcast('like_toggled', { postId, ...out });

    try {
      if (liked) {
        await createNotification({
          recipientId: post.user,
          actorId: req.user.id,
          type: 'like',
          entityType: 'community_post',
          entityId: post._id,
          url: `/community#post-${String(post._id)}`,
        });
      }
    } catch (e) {
      console.error('like notification error', e);
    }

    return res.json(out);
  } catch (error) {
    console.error('Toggle like error:', error);
    const msg = (error && error.message) || 'Server error';
    return res.status(msg === 'Post not found' ? 404 : 500).json({ message: process.env.NODE_ENV !== 'production' ? msg : 'Server error' });
  }
};

// Helper to hydrate comment likes counts + likedByMe
async function hydrateComments(comments, currentUserId, extra = {}) {
  const ids = comments.map((c) => c._id);
  const likeCounts = ids.length
    ? await PostCommentLike.aggregate([
        { $match: { comment: { $in: ids } } },
        { $group: { _id: '$comment', count: { $sum: 1 } } },
      ])
    : [];
  const countMap = new Map(likeCounts.map((l) => [String(l._id), l.count]));

  let likedSet = new Set();
  if (currentUserId && ids.length) {
    const mine = await PostCommentLike.find({ comment: { $in: ids }, user: currentUserId }).select('comment');
    likedSet = new Set(mine.map((l) => String(l.comment)));
  }

  return comments.map((c) => ({
    _id: c._id,
    user: {
      _id: c.user?._id || '',
      username: c.user?.username || 'Anonymous',
      profile: {
        fullName: c.user?.profile?.fullName || undefined,
        avatar: c.user?.profile?.avatar || undefined,
      },
    },
    content: c.content || '',
    createdAt: c.createdAt ? c.createdAt.toISOString() : new Date().toISOString(),
    likesCount: countMap.get(String(c._id)) || 0,
    likedByMe: currentUserId ? likedSet.has(String(c._id)) : undefined,
    ...extra,
  }));
}

// @desc    Get comments for a post
// @route   GET /api/community/posts/:postId/comments
// @access  Public
exports.getComments = async (req, res) => {
  try {
    const { postId } = req.params;
    const max = Math.min(parseInt(req.query.limit, 10) || 100, 500);
    const currentUserId = getOptionalUserId(req);

    const comments = await PostComment.find({ post: postId, parent: null })
      .sort({ createdAt: 1 })
      .limit(max)
      .populate('user', 'username profile');

    const items = await hydrateComments(comments, currentUserId);
    return res.json(items);
  } catch (error) {
    console.error('Get comments error:', error);
    const msg = (error && error.message) || 'Server error';
    return res.status(500).json({ message: process.env.NODE_ENV !== 'production' ? msg : 'Server error' });
  }
};

// @desc    Get single comment metadata (for deep linking)
// @route   GET /api/community/comments/:commentId
// @access  Public
exports.getCommentById = async (req, res) => {
  try {
    const { commentId } = req.params;
    if (!mongoose.isValidObjectId(commentId)) {
      return res.status(400).json({ message: 'Invalid comment ID' });
    }
    const c = await PostComment.findById(commentId).select('_id post parent');
    if (!c) return res.status(404).json({ message: 'Comment not found' });
    return res.json({
      _id: String(c._id),
      post: String(c.post),
      parent: c.parent ? String(c.parent) : null,
    });
  } catch (error) {
    console.error('Get comment meta error:', error);
    return res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Toggle like on a comment or reply
// @route   POST /api/community/comments/:commentId/likes/toggle
// @access  Private
exports.toggleCommentLike = async (req, res) => {
  try {
    const { commentId } = req.params;
    const userId = String(req.user.id);
    const comment = await PostComment.findById(commentId).select('_id');
    if (!comment) return res.status(404).json({ message: 'Comment not found' });

    const existing = await PostCommentLike.findOne({ comment: commentId, user: userId });
    let liked;
    if (existing) {
      await PostCommentLike.deleteOne({ _id: existing._id });
      liked = false;
    } else {
      try {
        await PostCommentLike.create({ comment: commentId, user: userId });
        liked = true;
      } catch (e) {
        if (e && e.code === 11000) liked = true;
        else throw e;
      }
    }

    const likesCount = await PostCommentLike.countDocuments({ comment: commentId });
    broadcast('comment_like_toggled', { commentId, likesCount, liked });
    return res.json({ likesCount, liked });
  } catch (error) {
    console.error('Toggle comment like error:', error);
    return res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Create a comment for a post
// @route   POST /api/community/posts/:postId/comments
// @access  Private
exports.createComment = async (req, res) => {
  try {
    const { postId } = req.params;
    const { content } = req.body || {};
    if (!content || !String(content).trim()) {
      return res.status(400).json({ message: 'Content is required' });
    }

    const post = await CommunityPost.findById(postId).select('_id user');
    if (!post) {
      return res.status(404).json({ message: 'Post not found' });
    }

    const mongoUser = await User.findById(req.user.id).select('username profile');
    const created = await PostComment.create({
      post: postId,
      user: req.user.id,
      content: String(content).trim(),
    });

    const response = {
      _id: created._id,
      user: {
        _id: String(req.user.id),
        username: mongoUser?.username || 'Anonymous',
        profile: { fullName: mongoUser?.profile?.fullName || undefined, avatar: mongoUser?.profile?.avatar || undefined },
      },
      content: created.content,
      createdAt: created.createdAt?.toISOString() || new Date().toISOString(),
      likesCount: 0,
    };
    broadcast('comment_created', { postId, comment: response });

    try {
      await createNotification({
        recipientId: post.user,
        actorId: req.user.id,
        type: 'comment',
        entityType: 'community_post',
        entityId: post._id,
        url: `/community#post-${String(post._id)}`,
      });
    } catch (e) {
      console.error('comment notification error', e);
    }

    try {
      await createMentionNotifications({
        actorId: req.user.id,
        entityType: 'community_comment',
        entityId: created._id,
        url: `/community#comment-${String(created._id)}`,
        text: created.content,
      });
    } catch (e) {
      console.error('comment mention notification error', e);
    }

    return res.status(201).json(response);
  } catch (error) {
    console.error('Create comment error:', error);
    const msg = (error && error.message) || 'Server error';
    return res.status(500).json({ message: process.env.NODE_ENV !== 'production' ? msg : 'Server error' });
  }
};

// @desc    Update a comment
// @route   PATCH /api/community/comments/:commentId
// @access  Private
exports.updateComment = async (req, res) => {
  try {
    const { commentId } = req.params;
    const { content } = req.body || {};
    const comment = await PostComment.findById(commentId).select('user content createdAt');
    if (!comment) {
      return res.status(404).json({ message: 'Comment not found' });
    }
    if (String(comment.user) !== String(req.user.id)) {
      return res.status(403).json({ message: 'Forbidden' });
    }
    if (!content || !String(content).trim()) {
      return res.status(400).json({ message: 'Content is required' });
    }
    comment.content = String(content).trim();
    await comment.save();
    const mongoUser = await User.findById(req.user.id).select('username profile');
    const likesCount = await PostCommentLike.countDocuments({ comment: commentId });
    const response = {
      _id: comment._id,
      user: {
        _id: String(req.user.id),
        username: mongoUser?.username || 'Anonymous',
        profile: { fullName: mongoUser?.profile?.fullName || undefined, avatar: mongoUser?.profile?.avatar || undefined },
      },
      content: comment.content,
      createdAt: comment.createdAt?.toISOString() || new Date().toISOString(),
      likesCount,
    };
    broadcast('comment_updated', { comment: response });
    return res.json(response);
  } catch (error) {
    console.error('Update comment error:', error);
    const msg = (error && error.message) || 'Server error';
    return res.status(500).json({ message: process.env.NODE_ENV !== 'production' ? msg : 'Server error' });
  }
};

// @desc    Delete a comment
// @route   DELETE /api/community/comments/:commentId
// @access  Private
exports.deleteComment = async (req, res) => {
  try {
    const { commentId } = req.params;
    const comment = await PostComment.findById(commentId).select('user');
    if (!comment) {
      return res.status(404).json({ message: 'Comment not found' });
    }
    if (String(comment.user) !== String(req.user.id)) {
      return res.status(403).json({ message: 'Forbidden' });
    }
    await Promise.all([
      PostCommentLike.deleteMany({ comment: commentId }),
      PostComment.deleteMany({ parent: commentId }),
      PostComment.deleteOne({ _id: commentId }),
    ]);
    broadcast('comment_deleted', { commentId });
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete comment error:', error);
    const msg = (error && error.message) || 'Server error';
    return res.status(500).json({ message: process.env.NODE_ENV !== 'production' ? msg : 'Server error' });
  }
};

// @desc    Get replies for a comment
// @route   GET /api/community/comments/:commentId/replies
// @access  Public
exports.getReplies = async (req, res) => {
  try {
    const { commentId } = req.params;
    const max = Math.min(parseInt(req.query.limit, 10) || 50, 200);
    const currentUserId = getOptionalUserId(req);
    const replies = await PostComment.find({ parent: commentId })
      .sort({ createdAt: 1 })
      .limit(max)
      .populate('user', 'username profile');

    const items = await hydrateComments(replies, currentUserId, { parent: commentId });
    return res.json(items);
  } catch (error) {
    console.error('Get replies error:', error);
    const msg = (error && error.message) || 'Server error';
    return res.status(500).json({ message: process.env.NODE_ENV !== 'production' ? msg : 'Server error' });
  }
};

// @desc    Create a reply to a comment
// @route   POST /api/community/comments/:commentId/replies
// @access  Private
exports.createReply = async (req, res) => {
  try {
    const { commentId } = req.params;
    const { content } = req.body || {};
    if (!content || !String(content).trim()) {
      return res.status(400).json({ message: 'Content is required' });
    }

    const parent = await PostComment.findById(commentId).select('post user');
    if (!parent) {
      return res.status(404).json({ message: 'Parent comment not found' });
    }

    const mongoUser = await User.findById(req.user.id).select('username profile');
    const created = await PostComment.create({
      post: parent.post,
      user: req.user.id,
      parent: commentId,
      content: String(content).trim(),
    });

    const response = {
      _id: created._id,
      user: {
        _id: String(req.user.id),
        username: mongoUser?.username || 'Anonymous',
        profile: { fullName: mongoUser?.profile?.fullName || undefined, avatar: mongoUser?.profile?.avatar || undefined },
      },
      content: created.content,
      createdAt: created.createdAt?.toISOString() || new Date().toISOString(),
      parent: commentId,
      likesCount: 0,
    };
    broadcast('reply_created', { commentId, reply: response });

    try {
      if (parent.user) {
        await createNotification({
          recipientId: parent.user,
          actorId: req.user.id,
          type: 'reply',
          entityType: 'community_comment',
          entityId: created._id,
          url: `/community#reply-${String(created._id)}`,
        });
      }
    } catch (e) {
      console.error('reply notification error', e);
    }

    try {
      await createMentionNotifications({
        actorId: req.user.id,
        entityType: 'community_comment',
        entityId: created._id,
        url: `/community#reply-${String(created._id)}`,
        text: created.content,
      });
    } catch (e) {
      console.error('reply mention notification error', e);
    }

    return res.status(201).json(response);
  } catch (error) {
    console.error('Create reply error:', error);
    const msg = (error && error.message) || 'Server error';
    return res.status(500).json({ message: process.env.NODE_ENV !== 'production' ? msg : 'Server error' });
  }
};
