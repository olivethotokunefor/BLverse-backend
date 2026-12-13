const mongoose = require('mongoose');

const shipSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    drama: { type: String, trim: true, maxlength: 120, default: '' },
    description: { type: String, trim: true, maxlength: 500, default: '' },
    manifest: { type: String, trim: true, maxlength: 2000, default: '' },
    tropes: { type: [String], default: [] },
    imageUrl: { type: String, trim: true, default: '' },
    // Current weekly cycle votes
    votesCount: { type: Number, default: 0 },
    voters: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    weekKey: { type: String, default: '' },
    // Cumulative stats across weeks
    allTimeVotesCount: { type: Number, default: 0 },
    weeklyWins: { type: Number, default: 0 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' } }
);

shipSchema.index({ voters: 1 });
shipSchema.index({ votesCount: -1 });
shipSchema.index({ allTimeVotesCount: -1 });

module.exports = mongoose.model('Ship', shipSchema);
