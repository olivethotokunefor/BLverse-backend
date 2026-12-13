const mongoose = require('mongoose');
const DramaComment = require('../models/DramaComment');
const { createNotification } = require('./notificationsController');

function serializeComment(c, currentUserId) {
  const uid = currentUserId ? String(currentUserId) : '';
  const likedBy = Array.isArray(c.likedBy) ? c.likedBy : [];
  return {
    _id: String(c._id),
    tmdbId: String(c.tmdbId),
    dramaTitle: c.dramaTitle || '',
    parent: c.parent ? String(c.parent) : null,
    user:
      c.user && typeof c.user === 'object'
        ? {
            _id: String(c.user._id),
            username: c.user.username || 'Reader',
            profile: c.user.profile || {},
          }
        : { _id: String(c.user), username: 'Reader', profile: {} },
    content: c.content || '',
    episodeNumber: c.episodeNumber ?? null,
    hasSpoiler: Boolean(c.hasSpoiler),
    likesCount: typeof c.likesCount === 'number' ? c.likesCount : likedBy.length,
    likedByMe: uid ? likedBy.some((id) => String(id) === uid) : false,
    createdAt: c.createdAt ? new Date(c.createdAt).toISOString() : new Date().toISOString(),
  };
}

// @desc    List threaded comments for a drama (by TMDB id or Drama id)
// @route   GET /api/dramas/:id/comments
// @access  Private
exports.listDramaComments = async (req, res) => {
  try {
    const tmdbId = String(req.params.id || '').trim();
    if (!tmdbId) return res.status(400).json({ message: 'Drama id is required' });

    const limit = Math.min(parseInt(req.query.limit, 10) || 200, 500);
    const comments = await DramaComment.find({ tmdbId })
      .sort({ createdAt: 1 })
      .limit(limit)
      .populate('user', 'username profile')
      .lean();

    const mapped = comments.map((c) => serializeComment(c, req.user?.id));
    const byId = new Map();
    for (const c of mapped) {
      byId.set(c._id, { ...c, replies: [] });
    }

    const roots = [];
    for (const c of mapped) {
      const node = byId.get(c._id);
      if (c.parent && byId.has(c.parent)) {
        byId.get(c.parent).replies.push(node);
      } else {
        roots.push(node);
      }
    }

    // Show newest top-level discussions first while preserving chronological replies
    roots.reverse();
    res.json({ items: roots, total: mapped.length });
  } catch (err) {
    console.error('listDramaComments error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Create a comment or reply on a drama
// @route   POST /api/dramas/:id/comments
// @access  Private
exports.createDramaComment = async (req, res) => {
  try {
    const tmdbId = String(req.params.id || '').trim();
    const { content, parentId, episodeNumber, hasSpoiler, dramaTitle } = req.body || {};

    if (!tmdbId) return res.status(400).json({ message: 'Drama id is required' });
    const text = String(content || '').trim();
    if (!text) return res.status(400).json({ message: 'Comment cannot be empty' });
    if (text.length > 2000) return res.status(400).json({ message: 'Comment cannot exceed 2000 characters' });

    let parent = null;
    if (parentId) {
      if (!mongoose.isValidObjectId(parentId)) {
        return res.status(400).json({ message: 'Invalid parent comment id' });
      }
      parent = await DramaComment.findById(parentId).select('_id user tmdbId');
      if (!parent || String(parent.tmdbId) !== tmdbId) {
        return res.status(404).json({ message: 'Parent comment not found' });
      }
    }

    const epNum = episodeNumber ? parseInt(episodeNumber, 10) : null;
    const comment = await DramaComment.create({
      tmdbId,
      dramaTitle: String(dramaTitle || '').trim().slice(0, 160),
      parent: parent ? parent._id : null,
      user: req.user.id,
      content: text,
      episodeNumber: epNum && epNum > 0 ? epNum : null,
      hasSpoiler: Boolean(hasSpoiler),
    });

    await comment.populate('user', 'username profile');

    if (parent && String(parent.user) !== String(req.user.id)) {
      try {
        await createNotification({
          recipient: parent.user,
          actor: req.user.id,
          type: 'reply',
          entityType: 'drama',
          entityId: tmdbId,
          message: `replied to your comment on ${dramaTitle || 'a drama'}`,
        });
      } catch {}
    }

    res.status(201).json({
      comment: { ...serializeComment(comment.toObject(), req.user.id), replies: [] },
    });
  } catch (err) {
    console.error('createDramaComment error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Toggle like on a drama comment
// @route   POST /api/dramas/comments/:commentId/like
// @access  Private
exports.toggleDramaCommentLike = async (req, res) => {
  try {
    const { commentId } = req.params;
    if (!mongoose.isValidObjectId(commentId)) {
      return res.status(400).json({ message: 'Invalid comment id' });
    }

    const comment = await DramaComment.findById(commentId);
    if (!comment) return res.status(404).json({ message: 'Comment not found' });

    const uid = String(req.user.id);
    const alreadyLiked = (comment.likedBy || []).some((id) => String(id) === uid);

    if (alreadyLiked) {
      comment.likedBy = comment.likedBy.filter((id) => String(id) !== uid);
    } else {
      comment.likedBy.push(req.user.id);
    }
    comment.likesCount = comment.likedBy.length;
    await comment.save();

    res.json({
      ok: true,
      likedByMe: !alreadyLiked,
      likesCount: comment.likesCount,
    });
  } catch (err) {
    console.error('toggleDramaCommentLike error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Delete a drama comment (and its direct replies)
// @route   DELETE /api/dramas/comments/:commentId
// @access  Private
exports.deleteDramaComment = async (req, res) => {
  try {
    const { commentId } = req.params;
    if (!mongoose.isValidObjectId(commentId)) {
      return res.status(400).json({ message: 'Invalid comment id' });
    }

    const comment = await DramaComment.findById(commentId);
    if (!comment) return res.status(404).json({ message: 'Comment not found' });

    if (String(comment.user) !== String(req.user.id) && req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Not authorized to delete this comment' });
    }

    await DramaComment.deleteMany({ $or: [{ _id: comment._id }, { parent: comment._id }] });
    res.json({ ok: true });
  } catch (err) {
    console.error('deleteDramaComment error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

