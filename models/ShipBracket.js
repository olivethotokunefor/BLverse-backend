const mongoose = require('mongoose');

const matchupSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    round: { type: Number, required: true }, // 1 = Quarterfinals/Opening, 2 = Semifinals, 3 = Finals
    shipA: {
      shipId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ship' },
      name: String,
      drama: String,
      imageUrl: String,
      votes: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    },
    shipB: {
      shipId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ship' },
      name: String,
      drama: String,
      imageUrl: String,
      votes: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    },
    winnerShipId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ship', default: null },
    winnerName: { type: String, default: '' },
  },
  { _id: false }
);

const shipBracketSchema = new mongoose.Schema(
  {
    kind: {
      type: String,
      enum: ['hall_of_fame', 'seasonal_bracket'],
      required: true,
      index: true,
    },
    // For hall_of_fame records
    weekKey: { type: String, index: true },
    winningShip: { type: mongoose.Schema.Types.ObjectId, ref: 'Ship' },
    winnerName: { type: String, default: '' },
    winnerDrama: { type: String, default: '' },
    winnerImageUrl: { type: String, default: '' },
    winningVotes: { type: Number, default: 0 },

    // For seasonal_bracket records
    seasonKey: { type: String, index: true },
    title: { type: String, default: '' },
    currentRound: { type: Number, default: 1 },
    totalRounds: { type: Number, default: 3 },
    roundStartedAt: { type: Date, default: Date.now },
    status: { type: String, enum: ['active', 'completed'], default: 'active' },
    championName: { type: String, default: '' },
    championDrama: { type: String, default: '' },
    matchups: { type: [matchupSchema], default: [] },
  },
  { timestamps: true }
);

module.exports = mongoose.model('ShipBracket', shipBracketSchema);

