const Ship = require('../models/Ship');

function serializeShip(s, userId) {
  return {
    _id: s._id,
    name: s.name,
    drama: s.drama || '',
    description: s.description || '',
    imageUrl: s.imageUrl || '',
    votesCount: s.votesCount || 0,
    votedByMe: userId
      ? (s.voters || []).some((v) => String(v) === String(userId))
      : false,
  };
}

// @desc    Get ships sorted by votes (supports optional ?q= filter)
// @route   GET /api/ships
// @access  Private
exports.getShips = async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 100);
    const q = (req.query.q || '').toString().trim();
    const userId = req.user && req.user.id;

    const filter = {};
    if (q) {
      const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: regex }, { drama: regex }, { description: regex }];
    }

    const ships = await Ship.find(filter).sort({ votesCount: -1, createdAt: -1 }).limit(limit).lean();
    res.json(ships.map((s) => serializeShip(s, userId)));
  } catch (error) {
    console.error('Get ships error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Nominate / create a new ship
// @route   POST /api/ships
// @access  Private
exports.createShip = async (req, res) => {
  try {
    const { name, drama, description, imageUrl } = req.body || {};
    const cleanName = String(name || '').trim().slice(0, 100);
    if (!cleanName) {
      return res.status(400).json({ message: 'Ship name is required' });
    }

    // Prevent duplicates (case-insensitive)
    const existing = await Ship.findOne({
      name: { $regex: new RegExp(`^${cleanName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
    });
    if (existing) {
      return res.status(409).json({ message: `"${existing.name}" is already on the leaderboard!` });
    }

    const ship = await Ship.create({
      name: cleanName,
      drama: String(drama || '').trim().slice(0, 120),
      description: String(description || '').trim().slice(0, 500),
      imageUrl: String(imageUrl || '').trim().slice(0, 500),
      votesCount: 1,
      voters: [req.user.id],
      createdBy: req.user.id,
    });

    res.status(201).json(serializeShip(ship.toObject(), req.user.id));
  } catch (error) {
    console.error('Create ship error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Toggle vote for a ship (vote / un-vote)
// @route   POST /api/ships/:id/vote
// @access  Private
exports.voteShip = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const ship = await Ship.findById(id);
    if (!ship) {
      return res.status(404).json({ message: 'Ship not found' });
    }

    const alreadyVoted = ship.voters.some((v) => String(v) === String(userId));

    if (alreadyVoted) {
      ship.voters = ship.voters.filter((v) => String(v) !== String(userId));
      ship.votesCount = Math.max(0, ship.votesCount - 1);
    } else {
      ship.voters.push(userId);
      ship.votesCount += 1;
    }

    await ship.save();

    res.json(serializeShip(ship.toObject(), userId));
  } catch (error) {
    console.error('Vote ship error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};
