const User = require('../models/User');
const Notification = require('../models/Notification');
const mongoose = require('mongoose');
const { createNotification } = require('./notificationsController');

function serializePublicUser(u, currentUserId) {
  const followers = Array.isArray(u.followers) ? u.followers : [];
  const following = Array.isArray(u.following) ? u.following : [];
  const isMe = currentUserId && String(u._id) === String(currentUserId);

  return {
    _id: u._id,
    username: u.username,
    email: isMe ? u.email : undefined,
    role: u.role,
    profile: u.profile || {},
    preferences: {
      favoriteCountries: u.preferences?.favoriteCountries || [],
      favoriteGenres: u.preferences?.favoriteGenres || [],
      weeklyDigest: u.preferences?.weeklyDigest !== false,
    },
    onboardingCompleted: isMe ? !!u.onboardingCompleted : undefined,
    followersCount: followers.length,
    followingCount: following.length,
    isFollowing: currentUserId
      ? followers.some((fid) => String(fid) === String(currentUserId))
      : false,
    createdAt: u.createdAt,
  };
}

async function resolveTargetUser(idOrUsername) {
  if (!idOrUsername || idOrUsername === 'undefined' || idOrUsername === 'null') {
    return null;
  }
  if (mongoose.isValidObjectId(idOrUsername)) {
    return await User.findById(idOrUsername).select('-password');
  }
  return await User.findOne({ username: idOrUsername }).select('-password');
}

// @desc    Get all users
// @route   GET /api/users
// @access  Private/Admin
exports.getUsers = async (req, res) => {
  try {
    const users = await User.find().select('-password');
    res.json(users);
  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Search users by username or profile fields
// @route   GET /api/users/search?q=
// @access  Private
exports.searchUsers = async (req, res) => {
  try {
    const q = (req.query.q || '').toString().trim();
    if (!q) return res.json([]);

    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');

    const users = await User.find({
      $or: [
        { username: regex },
        { 'profile.fullName': regex },
        { 'profile.location': regex },
        { 'profile.country': regex },
      ],
    })
      .select('-password')
      .limit(20);

    res.json(users.map((u) => serializePublicUser(u, req.user?.id)));
  } catch (error) {
    console.error('Search users error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Get suggested users to follow
// @route   GET /api/users/suggested?limit=12
// @access  Private
exports.getSuggestedUsers = async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 12, 30);
    const me = await User.findById(req.user.id).select('following');
    const excludeIds = [
      new mongoose.Types.ObjectId(String(req.user.id)),
      ...((me?.following || []).map((id) => new mongoose.Types.ObjectId(String(id)))),
    ];

    const candidates = await User.aggregate([
      { $match: { _id: { $nin: excludeIds } } },
      {
        $addFields: {
          followersCount: { $size: { $ifNull: ['$followers', []] } },
        },
      },
      { $sort: { followersCount: -1, createdAt: -1 } },
      { $limit: limit },
      {
        $project: {
          password: 0,
          verificationToken: 0,
          verificationTokenExpires: 0,
        },
      },
    ]);

    const items = candidates.map((u) => serializePublicUser(u, req.user.id));
    res.json(items);
  } catch (error) {
    console.error('Get suggested users error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Save onboarding preferences and mark onboarding complete
// @route   PUT /api/users/onboarding
// @access  Private
exports.completeOnboarding = async (req, res) => {
  try {
    const { favoriteCountries, favoriteGenres, country, bio, skipped } = req.body || {};

    const user = await User.findById(req.user.id).select('-password');
    if (!user) return res.status(404).json({ message: 'User not found' });

    if (!skipped) {
      if (Array.isArray(favoriteCountries)) {
        user.preferences = user.preferences || {};
        user.preferences.favoriteCountries = favoriteCountries
          .map((c) => String(c).trim())
          .filter(Boolean)
          .slice(0, 15);
      }
      if (Array.isArray(favoriteGenres)) {
        user.preferences = user.preferences || {};
        user.preferences.favoriteGenres = favoriteGenres
          .map((g) => String(g).trim())
          .filter(Boolean)
          .slice(0, 15);
      }
      if (typeof country === 'string' && country.trim()) {
        user.profile = user.profile || {};
        user.profile.country = country.trim().slice(0, 80);
      }
      if (typeof bio === 'string' && bio.trim()) {
        user.profile = user.profile || {};
        user.profile.bio = bio.trim().slice(0, 500);
      }
    }

    user.onboardingCompleted = true;
    await user.save();

    res.json(serializePublicUser(user, req.user.id));
  } catch (error) {
    console.error('Complete onboarding error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Toggle follow / unfollow a user
// @route   POST /api/users/:id/follow
// @access  Private
exports.toggleFollow = async (req, res) => {
  try {
    const target = await resolveTargetUser(req.params.id);
    if (!target) return res.status(404).json({ message: 'User not found' });

    const currentUserId = String(req.user.id);
    const targetUserId = String(target._id);

    if (currentUserId === targetUserId) {
      return res.status(400).json({ message: 'You cannot follow yourself' });
    }

    const alreadyFollowing = (target.followers || []).some((id) => String(id) === currentUserId);

    if (alreadyFollowing) {
      await Promise.all([
        User.updateOne({ _id: target._id }, { $pull: { followers: req.user.id } }),
        User.updateOne({ _id: req.user.id }, { $pull: { following: target._id } }),
      ]);
    } else {
      await Promise.all([
        User.updateOne({ _id: target._id }, { $addToSet: { followers: req.user.id } }),
        User.updateOne({ _id: req.user.id }, { $addToSet: { following: target._id } }),
      ]);

      // Send follow notification (dedup within 24h)
      try {
        const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const recent = await Notification.findOne({
          recipient: target._id,
          actor: req.user.id,
          type: 'follow',
          createdAt: { $gte: since },
        }).select('_id');

        if (!recent) {
          const actor = await User.findById(req.user.id).select('username');
          await createNotification({
            recipientId: target._id,
            actorId: req.user.id,
            type: 'follow',
            entityType: 'profile',
            entityId: req.user.id,
            url: `/profile/${actor?.username || currentUserId}`,
          });
        }
      } catch (e) {
        console.error('follow notification error:', e);
      }
    }

    const updatedTarget = await User.findById(target._id).select('followers following');
    res.json({
      following: !alreadyFollowing,
      followersCount: (updatedTarget?.followers || []).length,
      followingCount: (updatedTarget?.following || []).length,
    });
  } catch (error) {
    console.error('Toggle follow error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Get user by ID or username
// @route   GET /api/users/:id
// @access  Private
exports.getUserById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || id === 'undefined' || id === 'null') {
      return res.status(400).json({ message: 'Invalid user identifier' });
    }

    const user = await resolveTargetUser(id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    const payload = serializePublicUser(user, req.user?.id);
    if (req.user?.id && String(user._id) !== String(req.user.id)) {
      const me = await User.findById(req.user.id).select('blockedUsers').lean();
      const myBlocked = Array.isArray(me?.blockedUsers) ? me.blockedUsers.map(String) : [];
      payload.isBlockedByMe = myBlocked.includes(String(user._id));
    }

    res.json(payload);
  } catch (error) {
    console.error('Get user by ID error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Update user profile
// @route   PUT /api/users/profile
// @access  Private
exports.updateProfile = async (req, res) => {
  try {
    let { fullName, bio, location, avatar, country, favoriteDramas, favoriteShips, weeklyDigest } = req.body;
    if (typeof favoriteDramas === 'string') {
      favoriteDramas = favoriteDramas
        .split(',')
        .map((t) => String(t).trim())
        .filter(Boolean);
    }
    if (typeof favoriteShips === 'string') {
      favoriteShips = favoriteShips
        .split(',')
        .map((t) => String(t).trim())
        .filter(Boolean);
    }

    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    const existing = user.profile || {};
    user.profile = {
      fullName: fullName ?? existing.fullName,
      bio: bio ?? existing.bio,
      location: location ?? existing.location,
      avatar: avatar ?? existing.avatar,
      country: country ?? existing.country,
      favoriteDramas: Array.isArray(favoriteDramas) ? favoriteDramas : (existing.favoriteDramas || []),
      favoriteShips: Array.isArray(favoriteShips) ? favoriteShips : (existing.favoriteShips || []),
    };

    if (typeof weeklyDigest === 'boolean') {
      user.preferences = {
        ...(user.preferences || {}),
        weeklyDigest,
      };
    }

    const updatedUser = await user.save();
    res.json(serializePublicUser(updatedUser, req.user.id));
  } catch (error) {
    console.error('Update profile error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Delete user
// @route   DELETE /api/users/:id
// @access  Private/Admin
exports.deleteUser = async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }
    if (user._id.toString() !== req.user.id && req.user.role !== 'admin') {
      return res.status(401).json({ message: 'Not authorized' });
    }
    await user.deleteOne();
    res.json({ message: 'User removed' });
  } catch (error) {
    console.error('Delete user error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};
