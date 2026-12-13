const mongoose = require('mongoose');
const Report = require('../models/Report');
const User = require('../models/User');

// @desc    Submit a content or user report
// @route   POST /api/moderation/reports
// @access  Private
exports.createReport = async (req, res) => {
  try {
    const { targetType, targetId, targetOwner, reason, details } = req.body || {};
    const validTypes = new Set(['post', 'comment', 'drama_comment', 'work', 'user', 'message']);
    const validReasons = new Set([
      'spam',
      'harassment',
      'hate_speech',
      'nsfw_untagged',
      'spoilers_untagged',
      'misinformation',
      'other',
    ]);

    if (!validTypes.has(targetType)) {
      return res.status(400).json({ message: 'Invalid report targetType' });
    }
    if (!targetId || !String(targetId).trim()) {
      return res.status(400).json({ message: 'targetId is required' });
    }

    const cleanTargetId = String(targetId).trim();
    const existingOpen = await Report.findOne({
      reporter: req.user.id,
      targetType,
      targetId: cleanTargetId,
      status: 'open',
    });

    if (existingOpen) {
      return res.status(200).json({
        ok: true,
        alreadyReported: true,
        report: existingOpen,
        message: 'You already submitted a report for this item. Our team will review it.',
      });
    }

    const ownerId =
      targetOwner && mongoose.isValidObjectId(targetOwner) ? targetOwner : null;

    const report = await Report.create({
      reporter: req.user.id,
      targetType,
      targetId: cleanTargetId,
      targetOwner: ownerId,
      reason: validReasons.has(reason) ? reason : 'other',
      details: String(details || '').trim().slice(0, 1000),
    });

    res.status(201).json({
      ok: true,
      report,
      message: 'Report submitted. Thank you for helping keep BLverse safe.',
    });
  } catch (err) {
    console.error('createReport error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    List reports (admin moderation queue)
// @route   GET /api/moderation/reports
// @access  Private/Admin
exports.listReports = async (req, res) => {
  try {
    const status = req.query.status ? String(req.query.status) : null;
    const filter = {};
    if (status && ['open', 'reviewed', 'dismissed', 'actioned'].includes(status)) {
      filter.status = status;
    }

    const items = await Report.find(filter)
      .sort({ createdAt: -1 })
      .limit(100)
      .populate('reporter', 'username')
      .populate('targetOwner', 'username')
      .lean();

    res.json({ items });
  } catch (err) {
    console.error('listReports error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Update report status (admin)
// @route   PATCH /api/moderation/reports/:id
// @access  Private/Admin
exports.updateReportStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body || {};
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: 'Invalid report id' });
    if (!['open', 'reviewed', 'dismissed', 'actioned'].includes(status)) {
      return res.status(400).json({ message: 'Invalid status' });
    }

    const updated = await Report.findByIdAndUpdate(
      id,
      { status, reviewedBy: req.user.id, reviewedAt: new Date() },
      { new: true }
    );
    if (!updated) return res.status(404).json({ message: 'Report not found' });

    res.json({ ok: true, report: updated });
  } catch (err) {
    console.error('updateReportStatus error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Get list of users blocked by the current user
// @route   GET /api/moderation/blocks
// @access  Private
exports.listBlockedUsers = async (req, res) => {
  try {
    const me = await User.findById(req.user.id)
      .select('blockedUsers')
      .populate('blockedUsers', 'username profile')
      .lean();

    const items = Array.isArray(me?.blockedUsers) ? me.blockedUsers : [];
    res.json({ items });
  } catch (err) {
    console.error('listBlockedUsers error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Toggle block/unblock for a target user
// @route   POST /api/moderation/blocks/:userId
// @access  Private
exports.toggleBlockUser = async (req, res) => {
  try {
    const targetParam = req.params.userId;
    const targetUser = mongoose.isValidObjectId(targetParam)
      ? await User.findById(targetParam).select('_id username')
      : await User.findOne({ username: targetParam }).select('_id username');

    if (!targetUser) return res.status(404).json({ message: 'User not found' });
    if (String(targetUser._id) === String(req.user.id)) {
      return res.status(400).json({ message: 'You cannot block yourself' });
    }

    const me = await User.findById(req.user.id).select('_id blockedUsers following followers');
    if (!me) return res.status(404).json({ message: 'User not found' });

    const currentBlocked = Array.isArray(me.blockedUsers) ? me.blockedUsers : [];
    const targetStr = String(targetUser._id);
    const alreadyBlocked = currentBlocked.some((id) => String(id) === targetStr);

    if (alreadyBlocked) {
      me.blockedUsers = currentBlocked.filter((id) => String(id) !== targetStr);
      await me.save();
      return res.json({ ok: true, blocked: false, username: targetUser.username });
    }

    me.blockedUsers = [...currentBlocked, targetUser._id];
    // Sever mutual follows when blocking
    me.following = (me.following || []).filter((id) => String(id) !== targetStr);
    me.followers = (me.followers || []).filter((id) => String(id) !== targetStr);
    await me.save();

    await User.updateOne(
      { _id: targetUser._id },
      { $pull: { following: me._id, followers: me._id } }
    );

    return res.json({ ok: true, blocked: true, username: targetUser.username });
  } catch (err) {
    console.error('toggleBlockUser error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

