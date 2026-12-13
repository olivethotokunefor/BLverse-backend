const mongoose = require('mongoose');

const watchMessageSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    username: { type: String, required: true },
    content: { type: String, required: true, maxlength: 500 },
    episodeTimestampSec: { type: Number, default: 0 },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const watchPartySchema = new mongoose.Schema(
  {
    host: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true, trim: true, maxlength: 140 },
    dramaTitle: { type: String, required: true, trim: true, maxlength: 140 },
    episodeNumber: { type: Number, default: 1, min: 1 },
    scheduledFor: { type: Date, default: Date.now },
    status: { type: String, enum: ['upcoming', 'live', 'ended'], default: 'live' },
    notes: { type: String, trim: true, maxlength: 400, default: '' },
    timerSeconds: { type: Number, default: 0 },
    timerRunning: { type: Boolean, default: false },
    timerUpdatedAt: { type: Date, default: Date.now },
    participants: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    messages: { type: [watchMessageSchema], default: [] },
  },
  { timestamps: true }
);

watchPartySchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model('WatchParty', watchPartySchema);

